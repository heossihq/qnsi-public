//! Internal shared HTTP plumbing for the public service modules.
//! End users should call `Client::vault()`, `Client::kms()`, or
//! `Client::audit()` rather than construct this directly.

use reqwest::{Method, StatusCode};
use serde::Serialize;
use serde_json::Value;
use std::sync::Arc;

use crate::activation::{parse_api_error, Activation};
use crate::errors::{Error, NetworkError};

#[derive(Clone)]
pub struct ServiceClient {
    pub activation: Arc<Activation>,
    pub http: reqwest::Client,
    pub path_prefix: &'static str,
}

impl ServiceClient {
    pub fn new(
        activation: Arc<Activation>,
        http: reqwest::Client,
        path_prefix: &'static str,
    ) -> Self {
        Self {
            activation,
            http,
            path_prefix,
        }
    }

    pub async fn request<B: Serialize>(
        &self,
        method: Method,
        path: &str,
        body: Option<&B>,
        query: Option<&[(&str, String)]>,
        idempotency_key: Option<&str>,
    ) -> Result<Value, Error> {
        // Serialize once, here, so the rest of the request path is a single
        // non-generic function whose every branch is exercised by one test suite.
        self.request_value(
            method,
            path,
            body.map(serde_json::to_value),
            query,
            idempotency_key,
        )
        .await
    }

    async fn request_value(
        &self,
        method: Method,
        path: &str,
        body: Option<serde_json::Result<Value>>,
        query: Option<&[(&str, String)]>,
        idempotency_key: Option<&str>,
    ) -> Result<Value, Error> {
        let url = format!("{}{}{}", self.activation.base_url(), self.path_prefix, path);
        let body = body.transpose().map_err(|e| NetworkError {
            op: "serialize body".into(),
            url: url.clone(),
            cause: e.to_string(),
        })?;

        // Lazy activation - first call exercises the handshake. The resolved
        // tenantId is injected into object bodies below.
        let tenant_id = self.activation.get().await?.tenant_id;

        let resp = self
            .send(
                method.clone(),
                &url,
                body.as_ref(),
                query,
                idempotency_key,
                &tenant_id,
            )
            .await?;

        let resp = if resp.status() == StatusCode::UNAUTHORIZED {
            drop(resp);
            self.activation.invalidate();
            let tenant_id = self.activation.get().await?.tenant_id;
            self.send(
                method,
                &url,
                body.as_ref(),
                query,
                idempotency_key,
                &tenant_id,
            )
            .await?
        } else {
            resp
        };

        let status = resp.status();
        let url = resp.url().to_string();
        let body_text = resp.text().await.map_err(|e| NetworkError {
            op: "read body".into(),
            url,
            cause: e.to_string(),
        })?;

        if !status.is_success() {
            return Err(parse_api_error(status, &body_text).into());
        }

        if status == StatusCode::NO_CONTENT || body_text.is_empty() {
            return Ok(Value::Object(serde_json::Map::new()));
        }

        let parsed: Value =
            serde_json::from_str(&body_text).map_err(|_| crate::errors::ApiError {
                status_code: status.as_u16(),
                code: None,
                message: "response is not valid JSON".into(),
                body: None,
            })?;

        Ok(parsed)
    }

    async fn send(
        &self,
        method: Method,
        url: &str,
        body: Option<&Value>,
        query: Option<&[(&str, String)]>,
        idempotency_key: Option<&str>,
        tenant_id: &str,
    ) -> Result<reqwest::Response, NetworkError> {
        let mut req = self
            .http
            .request(method.clone(), url)
            .header("authorization", self.activation.auth_header())
            .header("accept", "application/json");
        if let Some(b) = body {
            // Backend write schemas REQUIRE a tenantId (uuid) and scope the row to
            // it. Inject the activated tenantId into object bodies centrally rather
            // than per-method (mirrors the Python SDK's _service.py:74-75 and the npm
            // SDK's withTenantId); a caller-supplied tenantId always wins. Omitting
            // it is what shipped silent "missing tenantId" 400s + stripped fields.
            let mut value = b.clone();
            if let Value::Object(ref mut map) = value {
                map.entry("tenantId")
                    .or_insert_with(|| Value::String(tenant_id.to_string()));
            }
            req = req.json(&value);
        }
        // Inject the activated tenantId into the query too (npm withTenantIdQuery):
        // GET/DELETE endpoints (e.g. GET /kms/v1/keys/:id, /crypto/v1/assets) read
        // tenantId from the query and 400 without it; the body injection above cannot
        // help a body-less request. A caller-supplied query tenantId wins.
        let mut query_pairs: Vec<(String, String)> = query
            .map(|q| q.iter().map(|(k, v)| (k.to_string(), v.clone())).collect())
            .unwrap_or_default();
        if !query_pairs.iter().any(|(k, _)| k == "tenantId") {
            query_pairs.push(("tenantId".to_string(), tenant_id.to_string()));
        }
        req = req.query(&query_pairs);
        if let Some(key) = idempotency_key {
            req = req.header("idempotency-key", key);
        }
        req.send().await.map_err(|e| NetworkError {
            op: method.to_string(),
            url: url.to_string(),
            cause: e.to_string(),
        })
    }
}

#[cfg(test)]
mod tests {
    //! Every path of the shared request pipeline, against local HTTP servers.
    //! Local wire-contract evidence only, not production availability evidence.
    use super::*;
    use serde::ser::Error as _;
    use serde_json::json;
    use std::io::{Read, Write};
    use std::net::{Shutdown, TcpListener};
    use std::thread::JoinHandle;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const ACTIVATE: &str = "/billing/v1/sdk/activate";

    /// A body type whose serialization always fails.
    struct Unserializable;
    impl Serialize for Unserializable {
        fn serialize<S: serde::Serializer>(&self, _: S) -> Result<S::Ok, S::Error> {
            Err(S::Error::custom("not serializable"))
        }
    }

    fn service(base_url: &str) -> ServiceClient {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let activation = Arc::new(Activation::new(
            "test-key".into(),
            base_url.into(),
            http.clone(),
        ));
        ServiceClient::new(activation, http, "/proxy/test/v1")
    }

    fn activation(tenant_id: &str) -> Value {
        json!({"tenantId": tenant_id, "tier": "free", "limits": {}, "expiresInSeconds": 3600})
    }

    async fn mount_activation(server: &MockServer, response: ResponseTemplate, times: u64) {
        Mock::given(method("POST"))
            .and(path(ACTIVATE))
            .respond_with(response)
            .up_to_n_times(times)
            .with_priority(1)
            .mount(server)
            .await;
    }

    fn http_response(status_line: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
    }

    /// One scripted raw response per connection. An empty script entry closes
    /// the connection without a response; a short body with a larger
    /// Content-Length is a truncated response.
    fn scripted(responses: Vec<String>) -> (String, JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base_url = format!("http://{}", listener.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            for (response, stream) in responses.iter().zip(listener.incoming()) {
                let mut stream = stream.unwrap();
                let _ = stream.read(&mut [0u8; 65536]).unwrap();
                stream.write_all(response.as_bytes()).unwrap();
                stream.shutdown(Shutdown::Write).unwrap();
                let _ = std::io::copy(&mut stream, &mut std::io::sink());
            }
        });
        (base_url, handle)
    }

    async fn get(sc: &ServiceClient) -> Result<Value, Error> {
        sc.request::<()>(Method::GET, "/items", None, None, None)
            .await
    }

    #[tokio::test]
    async fn serialization_failure_is_reported_before_activation() {
        let server = MockServer::start().await;
        let error = service(&server.uri())
            .request(Method::POST, "/items", Some(&Unserializable), None, None)
            .await
            .unwrap_err();
        assert_eq!(
            error.to_string(),
            format!(
                "qnsi: network error on serialize body {}/proxy/test/v1/items: not serializable",
                server.uri()
            )
        );
        assert!(server.received_requests().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn activation_failure_stops_the_request() {
        let server = MockServer::start().await;
        mount_activation(
            &server,
            ResponseTemplate::new(401)
                .set_body_json(json!({"code": "INVALID_API_KEY", "message": "API key not found"})),
            1,
        )
        .await;
        assert_eq!(
            get(&service(&server.uri())).await.unwrap_err().to_string(),
            "qnsi: auth error (INVALID_API_KEY): API key not found"
        );
        assert_eq!(server.received_requests().await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn request_binds_tenant_headers_query_and_body() {
        let server = MockServer::start().await;
        mount_activation(
            &server,
            ResponseTemplate::new(200).set_body_json(activation("tenant-1")),
            1,
        )
        .await;
        Mock::given(path("/proxy/test/v1/items"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"ok": true})))
            .mount(&server)
            .await;
        let sc = service(&server.uri());
        let injected = sc
            .request(
                Method::POST,
                "/items",
                Some(&json!({"name": "n"})),
                Some(&[("cursor", "c 1".to_string())]),
                Some("idem-1"),
            )
            .await
            .unwrap();
        assert_eq!(injected, json!({"ok": true}));
        sc.request(
            Method::PUT,
            "/items",
            Some(&json!({"tenantId": "caller-tenant"})),
            Some(&[("tenantId", "caller-query".to_string())]),
            None,
        )
        .await
        .unwrap();
        sc.request(Method::POST, "/items", Some(&json!([1, 2])), None, None)
            .await
            .unwrap();
        get(&sc).await.unwrap();

        let requests = server.received_requests().await.unwrap();
        assert_eq!(requests.len(), 5);
        let activation_body: Value = serde_json::from_slice(&requests[0].body).unwrap();
        assert_eq!(activation_body["sdkId"], "qnsi-rust");
        let first = &requests[1];
        assert_eq!(first.method.as_str(), "POST");
        assert_eq!(first.url.query(), Some("cursor=c+1&tenantId=tenant-1"));
        assert_eq!(first.headers["authorization"], "Bearer test-key");
        assert_eq!(first.headers["accept"], "application/json");
        assert_eq!(first.headers["idempotency-key"], "idem-1");
        assert_eq!(
            serde_json::from_slice::<Value>(&first.body).unwrap(),
            json!({"name": "n", "tenantId": "tenant-1"})
        );
        let caller = &requests[2];
        assert_eq!(caller.method.as_str(), "PUT");
        assert_eq!(caller.url.query(), Some("tenantId=caller-query"));
        assert!(!caller.headers.contains_key("idempotency-key"));
        assert_eq!(
            serde_json::from_slice::<Value>(&caller.body).unwrap(),
            json!({"tenantId": "caller-tenant"})
        );
        assert_eq!(
            serde_json::from_slice::<Value>(&requests[3].body).unwrap(),
            json!([1, 2])
        );
        let read = &requests[4];
        assert_eq!(read.method.as_str(), "GET");
        assert_eq!(read.url.query(), Some("tenantId=tenant-1"));
        assert!(read.body.is_empty());
    }

    #[tokio::test]
    async fn response_status_and_body_mapping() {
        let server = MockServer::start().await;
        mount_activation(
            &server,
            ResponseTemplate::new(200).set_body_json(activation("tenant-1")),
            1,
        )
        .await;
        let sc = service(&server.uri());
        for (route, response) in [
            ("/proxy/test/v1/no-content", ResponseTemplate::new(204)),
            ("/proxy/test/v1/empty", ResponseTemplate::new(200)),
            (
                "/proxy/test/v1/text",
                ResponseTemplate::new(200).set_body_string("not json"),
            ),
            (
                "/proxy/test/v1/missing",
                ResponseTemplate::new(404)
                    .set_body_json(json!({"code": "NOT_FOUND", "message": "no such item"})),
            ),
        ] {
            Mock::given(path(route))
                .respond_with(response)
                .mount(&server)
                .await;
        }
        let call = |route: &'static str| sc.request::<()>(Method::GET, route, None, None, None);
        assert_eq!(call("/no-content").await.unwrap(), json!({}));
        assert_eq!(call("/empty").await.unwrap(), json!({}));
        assert_eq!(
            call("/text").await.unwrap_err().to_string(),
            "qnsi: api error 200: response is not valid JSON"
        );
        assert_eq!(
            call("/missing").await.unwrap_err().to_string(),
            "qnsi: api error 404 NOT_FOUND: no such item"
        );
    }

    #[tokio::test]
    async fn unauthorized_response_reactivates_and_retries_once() {
        let server = MockServer::start().await;
        mount_activation(
            &server,
            ResponseTemplate::new(200).set_body_json(activation("tenant-1")),
            1,
        )
        .await;
        Mock::given(method("POST"))
            .and(path(ACTIVATE))
            .respond_with(ResponseTemplate::new(200).set_body_json(activation("tenant-2")))
            .mount(&server)
            .await;
        Mock::given(path("/proxy/test/v1/items"))
            .respond_with(ResponseTemplate::new(401))
            .up_to_n_times(1)
            .with_priority(1)
            .mount(&server)
            .await;
        Mock::given(path("/proxy/test/v1/items"))
            .respond_with(ResponseTemplate::new(200).set_body_json(json!({"retried": true})))
            .mount(&server)
            .await;
        let sc = service(&server.uri());
        let response = sc
            .request(
                Method::POST,
                "/items",
                Some(&json!({})),
                None,
                Some("idem-2"),
            )
            .await
            .unwrap();
        assert_eq!(response, json!({"retried": true}));
        let requests = server.received_requests().await.unwrap();
        assert_eq!(requests.len(), 4);
        let retry = &requests[3];
        assert_eq!(retry.url.query(), Some("tenantId=tenant-2"));
        assert_eq!(retry.headers["idempotency-key"], "idem-2");
        assert_eq!(
            serde_json::from_slice::<Value>(&retry.body).unwrap(),
            json!({"tenantId": "tenant-2"})
        );
    }

    #[tokio::test]
    async fn reactivation_failure_after_unauthorized_is_returned() {
        let server = MockServer::start().await;
        mount_activation(
            &server,
            ResponseTemplate::new(200).set_body_json(activation("tenant-1")),
            1,
        )
        .await;
        Mock::given(method("POST"))
            .and(path(ACTIVATE))
            .respond_with(
                ResponseTemplate::new(503).set_body_json(json!({"error": "billing unavailable"})),
            )
            .mount(&server)
            .await;
        Mock::given(path("/proxy/test/v1/items"))
            .respond_with(ResponseTemplate::new(401))
            .mount(&server)
            .await;
        assert_eq!(
            get(&service(&server.uri())).await.unwrap_err().to_string(),
            "qnsi: api error 503: billing unavailable"
        );
        assert_eq!(server.received_requests().await.unwrap().len(), 3);
    }

    #[tokio::test]
    async fn transport_failures_are_network_errors() {
        let activated = http_response("200 OK", &activation("tenant-1").to_string());
        let unauthorized = http_response("401 Unauthorized", "");
        let truncated =
            "HTTP/1.1 200 OK\r\nContent-Length: 64\r\nConnection: close\r\n\r\n{\"partial\""
                .to_string();
        for (script, expected_op) in [
            (vec![activated.clone(), String::new()], "GET"),
            (
                vec![
                    activated.clone(),
                    unauthorized,
                    activated.clone(),
                    String::new(),
                ],
                "GET",
            ),
            (vec![activated, truncated], "read body"),
        ] {
            let (base_url, handle) = scripted(script);
            let message = get(&service(&base_url)).await.unwrap_err().to_string();
            assert!(
                message.starts_with(&format!(
                    "qnsi: network error on {expected_op} {base_url}/proxy/test/v1/items"
                )),
                "{message}"
            );
            handle.join().unwrap();
        }
    }
}
