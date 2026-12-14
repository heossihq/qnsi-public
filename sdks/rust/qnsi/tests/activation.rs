use chrono::{Duration, Utc};
use serde_json::json;
use wiremock::matchers::{body_partial_json, header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

use qnsi::auth::LoginRequest;
use qnsi::{Client, ClientOptions, Error};

#[tokio::test]
async fn ensure_activated_succeeds() {
    let srv = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/billing/v1/sdk/activate"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "tenantId": "tenant-abc",
            "tier": "free",
            "limits": {},
            "activationToken": "t",
            "expiresAt": (Utc::now() + Duration::hours(1)).to_rfc3339(),
        })))
        .mount(&srv)
        .await;

    let c = Client::new(ClientOptions {
        api_key: "qnsp_pqc_test".into(),
        base_url: srv.uri(),
        timeout_seconds: 5,
    })
    .unwrap();
    let res = c.ensure_activated().await.unwrap();
    assert_eq!(res.tenant_id, "tenant-abc");
}

#[tokio::test]
async fn rejects_invalid_api_key() {
    let srv = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/billing/v1/sdk/activate"))
        .respond_with(ResponseTemplate::new(401).set_body_json(json!({
            "code": "INVALID_API_KEY",
            "message": "API key not found",
        })))
        .mount(&srv)
        .await;
    let c = Client::new(ClientOptions {
        api_key: "qnsp_pqc_bad".into(),
        base_url: srv.uri(),
        timeout_seconds: 5,
    })
    .unwrap();
    let err = c.ensure_activated().await.unwrap_err();
    match err {
        Error::Auth(_) => {}
        other => panic!("expected AuthError, got {other:?}"),
    }
}

#[test]
fn rejects_empty_api_key() {
    let err = Client::new(ClientOptions {
        api_key: "".into(),
        base_url: "https://example.com".into(),
        timeout_seconds: 5,
    })
    .unwrap_err();
    assert!(matches!(err, Error::Auth(_)));
}

#[tokio::test]
async fn activation_reports_the_qnsi_rust_sdk_id() {
    let srv = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/billing/v1/sdk/activate"))
        .and(body_partial_json(json!({ "sdkId": "qnsi-rust" })))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "tenantId": "tenant-abc",
            "tier": "free",
            "limits": {},
            "activationToken": "t",
            "expiresAt": (Utc::now() + Duration::hours(1)).to_rfc3339(),
        })))
        .expect(1)
        .mount(&srv)
        .await;
    let c = Client::new(ClientOptions {
        api_key: "qnsp_pqc_test".into(),
        base_url: srv.uri(),
        timeout_seconds: 5,
    })
    .unwrap();
    assert_eq!(c.ensure_activated().await.unwrap().tenant_id, "tenant-abc");
}

#[tokio::test]
async fn session_requests_send_the_x_qnsi_tenant_id_header() {
    let srv = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/edge/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "accessToken": "jwt-1",
            "refreshToken": "refresh-1",
        })))
        .mount(&srv)
        .await;
    Mock::given(method("GET"))
        .and(path("/auth/risk/policies"))
        .and(header("authorization", "Bearer jwt-1"))
        .and(header("x-qnsi-tenant-id", "tenant-abc"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({ "policies": [] })))
        .expect(1)
        .mount(&srv)
        .await;
    let c = Client::new(ClientOptions {
        api_key: "qnsp_pqc_test".into(),
        base_url: srv.uri(),
        timeout_seconds: 5,
    })
    .unwrap();
    c.auth()
        .login(LoginRequest {
            email: "user@example.com".into(),
            password: "test-password".into(),
            tenant_id: "tenant-abc".into(),
        })
        .await
        .unwrap();
    let policies = c.auth().list_risk_policies().await.unwrap();
    assert_eq!(policies, json!({ "policies": [] }));
    let requests = srv.received_requests().await.unwrap();
    assert!(requests
        .iter()
        .all(|request| !request.headers.contains_key("x-qnsp-tenant-id")));
}

mod common;

use common::{
    activated_server, activation_body, closed_base_url, http_response, rejecting_server, scripted,
    truncated_response, ACTIVATE, REJECTED,
};
use std::sync::Arc;

async fn activation_failure(status: u16, body: &str) -> String {
    let srv = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path(ACTIVATE))
        .respond_with(ResponseTemplate::new(status).set_body_string(body))
        .mount(&srv)
        .await;
    common::client(&srv.uri())
        .ensure_activated()
        .await
        .unwrap_err()
        .to_string()
}

#[test]
fn with_api_key_targets_production_with_default_timeout() {
    let options = ClientOptions::with_api_key("qnsp_pqc_key");
    assert_eq!(options.api_key, "qnsp_pqc_key");
    assert_eq!(options.base_url, "https://api.qnsi.heossi.com");
    assert_eq!(options.timeout_seconds, 15);
}

#[tokio::test]
async fn activation_request_contract_and_decoded_result() {
    let srv = activated_server().await;
    // A trailing slash on the base URL must not produce `//billing`.
    let c = common::client(&format!("{}/", srv.uri()));
    let result = c.ensure_activated().await.unwrap();
    assert_eq!(result.tenant_id, "tenant-test");
    assert_eq!(result.tier, "enterprise");
    assert_eq!(result.activation_token, "activation-token");
    assert_eq!(c.tenant_id().await.unwrap(), "tenant-test");
    assert_eq!(c.tier().await.unwrap(), "enterprise");
    assert_eq!(c.limits().await.unwrap()["maxKeys"], 10);
    assert!(c.has_feature("sseEnabled").await.unwrap());
    assert!(!c.has_feature("byohsm").await.unwrap());
    assert!(!c.has_feature("maxKeys").await.unwrap());
    assert!(!c.has_feature("absent").await.unwrap());
    let requests = srv.received_requests().await.unwrap();
    // One handshake serves every accessor while the activation is fresh.
    assert_eq!(requests.len(), 1);
    let request = &requests[0];
    assert_eq!(request.url.path(), ACTIVATE);
    assert_eq!(request.headers["authorization"], "Bearer qnsp_pqc_test");
    assert_eq!(request.headers["content-type"], "application/json");
    assert_eq!(
        request.headers["user-agent"],
        format!("qnsi-rust/{}", env!("CARGO_PKG_VERSION"))
    );
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&request.body).unwrap(),
        json!({"sdkId": "qnsi-rust", "sdkVersion": env!("CARGO_PKG_VERSION"), "runtime": "rust"})
    );
}

#[tokio::test]
async fn optional_activation_fields_default_to_empty() {
    let srv = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path(ACTIVATE))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"tenantId": "tenant-min", "expiresInSeconds": 3600})),
        )
        .mount(&srv)
        .await;
    let result = common::client(&srv.uri()).ensure_activated().await.unwrap();
    assert_eq!(result.tenant_id, "tenant-min");
    assert_eq!(result.tier, "");
    assert!(result.limits.is_empty());
    assert_eq!(result.activation_token, "");
}

#[tokio::test]
async fn accessors_surface_activation_rejection() {
    let srv = rejecting_server().await;
    let c = common::client(&srv.uri());
    assert_eq!(c.tenant_id().await.unwrap_err().to_string(), REJECTED);
    assert_eq!(c.tier().await.unwrap_err().to_string(), REJECTED);
    assert_eq!(c.limits().await.unwrap_err().to_string(), REJECTED);
    assert_eq!(
        c.has_feature("sseEnabled").await.unwrap_err().to_string(),
        REJECTED
    );
    // A rejected key is never cached: each call repeats the handshake.
    assert_eq!(srv.received_requests().await.unwrap().len(), 4);
}

#[tokio::test]
async fn near_expiry_activation_is_refreshed_not_reused() {
    let srv = MockServer::start().await;
    // 30 s remaining is inside the 60 s refresh buffer.
    Mock::given(method("POST"))
        .and(path(ACTIVATE))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"tenantId": "tenant-short", "expiresInSeconds": 30})),
        )
        .mount(&srv)
        .await;
    let c = common::client(&srv.uri());
    c.ensure_activated().await.unwrap();
    c.ensure_activated().await.unwrap();
    assert_eq!(srv.received_requests().await.unwrap().len(), 2);
}

#[tokio::test]
async fn concurrent_callers_wait_for_one_handshake() {
    let srv = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path(ACTIVATE))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(activation_body("tenant-test"))
                .set_delay(std::time::Duration::from_millis(300)),
        )
        .mount(&srv)
        .await;
    let c = Arc::new(common::client(&srv.uri()));
    let tasks: Vec<_> = (0..8)
        .map(|_| {
            let c = c.clone();
            tokio::spawn(async move { c.ensure_activated().await.unwrap().tenant_id })
        })
        .collect();
    for task in tasks {
        assert_eq!(task.await.unwrap(), "tenant-test");
    }
    assert_eq!(srv.received_requests().await.unwrap().len(), 1);
}

#[tokio::test]
async fn activation_http_failures_are_typed() {
    assert_eq!(
        activation_failure(403, "").await,
        "qnsi: auth error: activation rejected (HTTP 403)"
    );
    assert_eq!(
        activation_failure(403, r#"{"code":"TENANT_SUSPENDED","message":"suspended"}"#).await,
        "qnsi: auth error (TENANT_SUSPENDED): suspended"
    );
    assert_eq!(
        activation_failure(500, r#"{"code":"INTERNAL","error":"database down"}"#).await,
        "qnsi: api error 500 INTERNAL: database down"
    );
    assert_eq!(
        activation_failure(502, "bad gateway").await,
        "qnsi: api error 502: HTTP 502"
    );
}

#[tokio::test]
async fn malformed_activation_responses_are_rejected() {
    assert_eq!(
        activation_failure(200, "not json").await,
        "qnsi: api error 200: activation response is not valid JSON"
    );
    assert_eq!(
        activation_failure(200, "[]").await,
        "qnsi: api error 200: activation response is not a JSON object"
    );
    for body in [
        r#"{"expiresInSeconds":3600}"#,
        r#"{"tenantId":"  ","expiresInSeconds":3600}"#,
        r#"{"tenantId":7,"expiresInSeconds":3600}"#,
    ] {
        assert_eq!(
            activation_failure(200, body).await,
            "qnsi: api error 200: activation response missing tenantId"
        );
    }
    // A lifetime that passes the numeric bounds but overflows the calendar.
    assert_eq!(
        activation_failure(200, r#"{"tenantId":"t","expiresInSeconds":1e15}"#).await,
        "qnsi: api error 200: activation response has invalid lifetime"
    );
}

#[tokio::test]
async fn activation_transport_failures_are_network_errors() {
    let base_url = closed_base_url();
    let message = common::client(&base_url)
        .ensure_activated()
        .await
        .unwrap_err()
        .to_string();
    assert!(message.starts_with(&format!(
        "qnsi: network error on POST {base_url}{ACTIVATE}: "
    )));

    let (base_url, handle) = scripted(vec![truncated_response()]);
    let message = common::client(&base_url)
        .ensure_activated()
        .await
        .unwrap_err()
        .to_string();
    assert!(message.starts_with(&format!(
        "qnsi: network error on POST {base_url}{ACTIVATE}: "
    )));
    let heads = handle.join().unwrap();
    assert!(heads[0].starts_with(&format!("POST {ACTIVATE} HTTP/1.1\r\n")));

    // The scripted server itself serves a complete activation correctly.
    let (base_url, handle) = scripted(vec![http_response(
        "200 OK",
        &activation_body("tenant-raw").to_string(),
    )]);
    assert_eq!(
        common::client(&base_url).tenant_id().await.unwrap(),
        "tenant-raw"
    );
    handle.join().unwrap();
}
