//! Auth session client wire contract against local servers. Local evidence
//! only, not production availability evidence.
mod common;

use common::{closed_base_url, http_response, scripted, truncated_response};
use qnsi::auth::LoginRequest;
use qnsi::Client;
use serde_json::{json, Map, Value};
use wiremock::matchers::{body_json, header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

const NOT_LOGGED_IN: &str =
    "qnsi: api error 401 NOT_LOGGED_IN: Not logged in: call auth().login(...) first";

fn login_request() -> LoginRequest {
    LoginRequest {
        email: "user@example.com".into(),
        password: "test-password".into(),
        tenant_id: "tenant-abc".into(),
    }
}

fn object(value: Value) -> Map<String, Value> {
    value.as_object().unwrap().clone()
}

async fn respond(srv: &MockServer, http_method: &str, route: &str, response: ResponseTemplate) {
    Mock::given(method(http_method))
        .and(path(route))
        .respond_with(response)
        .mount(srv)
        .await;
}

async fn logged_in(srv: &MockServer, login_response: Value) -> Client {
    respond(
        srv,
        "POST",
        "/edge/auth/login",
        ResponseTemplate::new(200).set_body_json(login_response),
    )
    .await;
    let c = common::client(&srv.uri());
    c.auth().login(login_request()).await.unwrap();
    c
}

#[tokio::test]
async fn login_sends_credentials_without_auth_headers_and_caches_the_session() {
    let srv = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/edge/auth/login"))
        .and(body_json(json!({
            "email": "user@example.com",
            "password": "test-password",
            "tenantId": "tenant-abc",
        })))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(
                json!({"accessToken": "jwt-1", "refreshToken": {"token": "refresh-1"}}),
            ),
        )
        .expect(1)
        .mount(&srv)
        .await;
    let c = common::client(&srv.uri());
    assert_eq!(format!("{:?}", c.auth()), "AuthClient { logged_in: false }");
    let response = c.auth().login(login_request()).await.unwrap();
    assert_eq!(response["accessToken"], "jwt-1");
    // The session is shared by every auth() handle from the same Client.
    let session = c.auth().session().unwrap();
    assert_eq!(session.access_token, "jwt-1");
    assert_eq!(session.refresh_token.as_deref(), Some("refresh-1"));
    assert_eq!(session.tenant_id, "tenant-abc");
    assert_eq!(format!("{:?}", c.auth()), "AuthClient { logged_in: true }");
    let request = &srv.received_requests().await.unwrap()[0];
    assert!(!request.headers.contains_key("authorization"));
    assert!(!request.headers.contains_key("x-qnsi-tenant-id"));
    assert_eq!(request.headers["accept"], "application/json");
    assert_eq!(request.headers["content-type"], "application/json");
}

#[tokio::test]
async fn login_without_an_access_token_establishes_no_session() {
    let srv = MockServer::start().await;
    respond(
        &srv,
        "POST",
        "/edge/auth/login",
        ResponseTemplate::new(200).set_body_json(json!({"mfaRequired": true, "accessToken": 7})),
    )
    .await;
    let c = common::client(&srv.uri());
    let response = c.auth().login(login_request()).await.unwrap();
    assert_eq!(response["mfaRequired"], true);
    assert!(c.auth().session().is_none());
}

#[tokio::test]
async fn login_failures_are_typed() {
    let srv = MockServer::start().await;
    respond(
        &srv,
        "POST",
        "/edge/auth/login",
        ResponseTemplate::new(401)
            .set_body_json(json!({"code": "INVALID_CREDENTIALS", "message": "bad password"})),
    )
    .await;
    let c = common::client(&srv.uri());
    assert_eq!(
        c.auth()
            .login(login_request())
            .await
            .unwrap_err()
            .to_string(),
        "qnsi: api error 401 INVALID_CREDENTIALS: bad password"
    );
    assert!(c.auth().session().is_none());
}

#[tokio::test]
async fn refresh_updates_the_cached_session() {
    let srv = MockServer::start().await;
    let c = logged_in(
        &srv,
        json!({"accessToken": "jwt-1", "refreshToken": "refresh-1"}),
    )
    .await;
    Mock::given(method("POST"))
        .and(path("/edge/auth/token/refresh"))
        .and(body_json(json!({"refreshToken": "refresh-1"})))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(
                json!({"accessToken": "jwt-2", "refreshToken": {"token": "refresh-2"}}),
            ),
        )
        .up_to_n_times(1)
        .with_priority(1)
        .mount(&srv)
        .await;
    Mock::given(method("POST"))
        .and(path("/edge/auth/token/refresh"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"accessToken": "jwt-3"})))
        .mount(&srv)
        .await;
    c.auth().refresh_token("refresh-1").await.unwrap();
    let session = c.auth().session().unwrap();
    assert_eq!(session.access_token, "jwt-2");
    assert_eq!(session.refresh_token.as_deref(), Some("refresh-2"));
    // A refresh response without a new refresh token keeps the old one.
    c.auth().refresh_token("refresh-2").await.unwrap();
    let session = c.auth().session().unwrap();
    assert_eq!(session.access_token, "jwt-3");
    assert_eq!(session.refresh_token.as_deref(), Some("refresh-2"));
    let refresh = &srv.received_requests().await.unwrap()[1];
    assert!(!refresh.headers.contains_key("authorization"));
}

#[tokio::test]
async fn refresh_without_a_session_or_token_changes_nothing() {
    let srv = MockServer::start().await;
    respond(
        &srv,
        "POST",
        "/edge/auth/token/refresh",
        ResponseTemplate::new(200).set_body_json(json!({"accessToken": "jwt-9"})),
    )
    .await;
    let c = common::client(&srv.uri());
    assert_eq!(
        c.auth().refresh_token("refresh-x").await.unwrap(),
        json!({"accessToken": "jwt-9"})
    );
    assert!(c.auth().session().is_none());

    let srv = MockServer::start().await;
    let c = logged_in(&srv, json!({"accessToken": "jwt-1"})).await;
    respond(
        &srv,
        "POST",
        "/edge/auth/token/refresh",
        ResponseTemplate::new(200).set_body_json(json!({"status": "unchanged"})),
    )
    .await;
    c.auth().refresh_token("refresh-x").await.unwrap();
    let session = c.auth().session().unwrap();
    assert_eq!(session.access_token, "jwt-1");
    assert_eq!(session.refresh_token, None);
}

#[tokio::test]
async fn refresh_failure_is_returned() {
    let srv = MockServer::start().await;
    respond(
        &srv,
        "POST",
        "/edge/auth/token/refresh",
        ResponseTemplate::new(400).set_body_json(json!({"message": "refresh token expired"})),
    )
    .await;
    assert_eq!(
        common::client(&srv.uri())
            .auth()
            .refresh_token("old")
            .await
            .unwrap_err()
            .to_string(),
        "qnsi: api error 400: refresh token expired"
    );
}

#[tokio::test]
async fn session_operations_require_login_and_send_no_request() {
    let srv = MockServer::start().await;
    let auth = common::client(&srv.uri()).auth();
    assert_eq!(
        auth.revoke("r").await.unwrap_err().to_string(),
        NOT_LOGGED_IN
    );
    assert_eq!(
        auth.mfa_challenge(Map::new())
            .await
            .unwrap_err()
            .to_string(),
        NOT_LOGGED_IN
    );
    assert_eq!(
        auth.mfa_verify(Map::new()).await.unwrap_err().to_string(),
        NOT_LOGGED_IN
    );
    assert_eq!(
        auth.evaluate_risk(Map::new())
            .await
            .unwrap_err()
            .to_string(),
        NOT_LOGGED_IN
    );
    assert_eq!(
        auth.list_risk_policies().await.unwrap_err().to_string(),
        NOT_LOGGED_IN
    );
    assert!(srv.received_requests().await.unwrap().is_empty());
}

#[tokio::test]
async fn session_operations_send_the_session_jwt_and_tenant() {
    let srv = MockServer::start().await;
    let c = logged_in(&srv, json!({"accessToken": "jwt-1"})).await;
    for (route, body) in [
        ("/auth/token/revoke", json!({"token": "refresh-1"})),
        ("/auth/mfa/challenge", json!({"method": "totp"})),
        ("/auth/mfa/verify", json!({"code": "123456"})),
        ("/auth/risk/evaluate", json!({"ip": "203.0.113.7"})),
    ] {
        Mock::given(method("POST"))
            .and(path(route))
            .and(header("authorization", "Bearer jwt-1"))
            .and(header("x-qnsi-tenant-id", "tenant-abc"))
            .and(body_json(body))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"route": route})))
            .expect(1)
            .mount(&srv)
            .await;
    }
    Mock::given(method("GET"))
        .and(path("/auth/risk/policies"))
        .and(header("authorization", "Bearer jwt-1"))
        .and(header("x-qnsi-tenant-id", "tenant-abc"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"policies": []})))
        .expect(1)
        .mount(&srv)
        .await;
    let auth = c.auth();
    auth.revoke("refresh-1").await.unwrap();
    assert_eq!(
        auth.mfa_challenge(object(json!({"method": "totp"})))
            .await
            .unwrap(),
        json!({"route": "/auth/mfa/challenge"})
    );
    assert_eq!(
        auth.mfa_verify(object(json!({"code": "123456"})))
            .await
            .unwrap(),
        json!({"route": "/auth/mfa/verify"})
    );
    assert_eq!(
        auth.evaluate_risk(object(json!({"ip": "203.0.113.7"})))
            .await
            .unwrap(),
        json!({"route": "/auth/risk/evaluate"})
    );
    assert_eq!(
        auth.list_risk_policies().await.unwrap(),
        json!({"policies": []})
    );
}

#[tokio::test]
async fn revoke_failure_is_returned() {
    let srv = MockServer::start().await;
    let c = logged_in(&srv, json!({"accessToken": "jwt-1"})).await;
    respond(
        &srv,
        "POST",
        "/auth/token/revoke",
        ResponseTemplate::new(403).set_body_json(json!({"code": "FORBIDDEN", "message": "no"})),
    )
    .await;
    assert_eq!(
        c.auth().revoke("refresh-1").await.unwrap_err().to_string(),
        "qnsi: api error 403 FORBIDDEN: no"
    );
}

#[tokio::test]
async fn auth_response_bodies_are_mapped() {
    let srv = MockServer::start().await;
    let c = logged_in(&srv, json!({"accessToken": "jwt-1"})).await;
    respond(
        &srv,
        "POST",
        "/auth/mfa/challenge",
        ResponseTemplate::new(204),
    )
    .await;
    respond(&srv, "POST", "/auth/mfa/verify", ResponseTemplate::new(200)).await;
    respond(
        &srv,
        "POST",
        "/auth/risk/evaluate",
        ResponseTemplate::new(200).set_body_string("<html>"),
    )
    .await;
    let auth = c.auth();
    assert_eq!(auth.mfa_challenge(Map::new()).await.unwrap(), json!({}));
    assert_eq!(auth.mfa_verify(Map::new()).await.unwrap(), json!({}));
    assert_eq!(
        auth.evaluate_risk(Map::new())
            .await
            .unwrap_err()
            .to_string(),
        "qnsi: api error 200: response is not valid JSON"
    );
}

#[tokio::test]
async fn auth_transport_failures_are_network_errors() {
    let base_url = closed_base_url();
    let message = common::client(&base_url)
        .auth()
        .login(login_request())
        .await
        .unwrap_err()
        .to_string();
    assert!(message.starts_with(&format!(
        "qnsi: network error on POST {base_url}/edge/auth/login: "
    )));

    let (base_url, handle) = scripted(vec![
        http_response("200 OK", r#"{"accessToken":"jwt-raw"}"#),
        truncated_response(),
    ]);
    let c = common::client(&base_url);
    c.auth().login(login_request()).await.unwrap();
    let message = c.auth().list_risk_policies().await.unwrap_err().to_string();
    assert!(message.starts_with(&format!(
        "qnsi: network error on read body {base_url}/auth/risk/policies: "
    )));
    let heads = handle.join().unwrap();
    assert!(heads[1].starts_with("GET /auth/risk/policies HTTP/1.1\r\n"));
    assert!(heads[1].contains("authorization: Bearer jwt-raw\r\n"));
    assert!(heads[1].contains("x-qnsi-tenant-id: tenant-abc\r\n"));
}
