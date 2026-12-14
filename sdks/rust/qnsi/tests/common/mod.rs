//! Shared local test servers. Local wire-contract evidence only, not
//! production availability evidence.
// Each test binary that includes this module uses a different subset of it.
#![allow(dead_code)]
use chrono::{Duration, Utc};
use qnsi::{Client, ClientOptions};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener};
use std::thread::JoinHandle;
use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

pub const ACTIVATE: &str = "/billing/v1/sdk/activate";

pub fn client(base_url: &str) -> Client {
    Client::new(ClientOptions {
        api_key: "qnsp_pqc_test".into(),
        base_url: base_url.into(),
        timeout_seconds: 5,
    })
    .unwrap()
}

pub fn activation_body(tenant_id: &str) -> Value {
    json!({
        "tenantId": tenant_id,
        "tier": "enterprise",
        "limits": {"sseEnabled": true, "byohsm": false, "maxKeys": 10},
        "activationToken": "activation-token",
        "expiresAt": (Utc::now() + Duration::hours(1)).to_rfc3339(),
    })
}

/// A local server with a working activation endpoint for `tenant-test`.
pub async fn activated_server() -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path(ACTIVATE))
        .respond_with(ResponseTemplate::new(200).set_body_json(activation_body("tenant-test")))
        .mount(&server)
        .await;
    server
}

/// A local server whose activation endpoint rejects the API key.
pub async fn rejecting_server() -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path(ACTIVATE))
        .respond_with(
            ResponseTemplate::new(401)
                .set_body_json(json!({"code": "INVALID_API_KEY", "message": "API key not found"})),
        )
        .mount(&server)
        .await;
    server
}

pub const REJECTED: &str = "qnsi: auth error (INVALID_API_KEY): API key not found";

/// A base URL on which nothing listens: every request fails to connect.
pub fn closed_base_url() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    base_url
}

/// Serves one scripted raw HTTP response per connection, in order. The
/// response is written after the request head and any Content-Length body
/// have been read.
pub fn scripted(responses: Vec<String>) -> (String, JoinHandle<Vec<String>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    let handle = std::thread::spawn(move || {
        let mut heads = Vec::new();
        for (response, stream) in responses.iter().zip(listener.incoming()) {
            let mut stream = stream.unwrap();
            let mut received = Vec::new();
            let mut buffer = [0u8; 4096];
            let head_end = loop {
                let read = stream.read(&mut buffer).unwrap();
                assert!(read > 0, "connection closed before the request head");
                received.extend_from_slice(&buffer[..read]);
                if let Some(end) = received.windows(4).position(|w| w == b"\r\n\r\n") {
                    break end + 4;
                }
            };
            let head = String::from_utf8(received[..head_end].to_vec()).unwrap();
            let length = head
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("content-length")
                        .then(|| value.trim().parse::<usize>().unwrap())
                })
                .unwrap_or(0);
            while received.len() < head_end + length {
                let read = stream.read(&mut buffer).unwrap();
                assert!(read > 0, "connection closed before the request body");
                received.extend_from_slice(&buffer[..read]);
            }
            heads.push(head);
            stream.write_all(response.as_bytes()).unwrap();
            stream.shutdown(Shutdown::Write).unwrap();
            let _ = std::io::copy(&mut stream, &mut std::io::sink());
        }
        heads
    });
    (base_url, handle)
}

pub fn http_response(status_line: &str, body: &str) -> String {
    format!(
        "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

/// Headers promise 64 bytes; the connection closes after fewer.
pub fn truncated_response() -> String {
    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 64\r\nConnection: close\r\n\r\n{\"partial\"".to_string()
}
