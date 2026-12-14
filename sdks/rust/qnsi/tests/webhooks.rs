//! ML-DSA-65 webhook verification against the shared QNSI SDK test vector
//! (`webhook-test-vector.json`: a fixed-seed TEST key, not the production key).
//!
//! The vector was produced by `@noble/post-quantum` exactly as
//! security-monitoring-service signs deliveries. These tests verify it with the
//! RustCrypto `ml-dsa` crate this SDK ships, and sign the extra deliveries they
//! need with the same fixed-seed test key re-derived through RustCrypto.

use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::{DateTime, Duration, Utc};
use ml_dsa::{Keypair as _, MlDsa65, SigningKey};
use serde_json::{json, Value};
use sha3::{Digest, Sha3_256};

use qnsi::{
    default_webhook_keys, parse_webhook, Error, WebhookEvent, WebhookHeaders, WebhookKeys,
    WebhookVerifyOptions, MAX_WEBHOOK_SKEW, PRODUCTION_WEBHOOK_KEY_ID, WEBHOOK_EVENT_TYPE_HEADER,
    WEBHOOK_ID_HEADER, WEBHOOK_KEY_ID_HEADER, WEBHOOK_SIGNATURE_ALGORITHM,
    WEBHOOK_SIGNATURE_HEADER, WEBHOOK_TIMESTAMP_HEADER,
};

const PRODUCTION_KEY_SHA3_256: &str =
    "13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5";
const TEST_KEY_SEED_LABEL: &[u8] = b"qnsi-webhook-sdk-test-vector-v1";

struct Vector {
    key_id: String,
    public_key: Vec<u8>,
    public_key_sha3_256: String,
    webhook_id: String,
    timestamp: String,
    event_type: String,
    signature_header: String,
    body: Vec<u8>,
}

fn vector() -> Vector {
    let raw: Value = serde_json::from_str(include_str!("webhook-test-vector.json")).unwrap();
    let text = |key: &str| raw[key].as_str().unwrap().to_string();
    assert_eq!(text("algorithm"), "ML-DSA-65");
    Vector {
        key_id: text("keyId"),
        public_key: STANDARD.decode(text("publicKey")).unwrap(),
        public_key_sha3_256: text("publicKeySha3_256"),
        webhook_id: text("webhookId"),
        timestamp: text("timestamp"),
        event_type: text("eventType"),
        signature_header: text("signatureHeader"),
        body: STANDARD.decode(text("bodyBase64")).unwrap(),
    }
}

fn headers(v: &Vector) -> WebhookHeaders {
    WebhookHeaders {
        webhook_id: Some(v.webhook_id.clone()),
        timestamp: Some(v.timestamp.clone()),
        event_type: Some(v.event_type.clone()),
        key_id: Some(v.key_id.clone()),
        signature: Some(v.signature_header.clone()),
    }
}

fn at(timestamp: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(timestamp)
        .unwrap()
        .with_timezone(&Utc)
}

fn test_keys(v: &Vector) -> WebhookKeys {
    WebhookKeys::from([(v.key_id.clone(), v.public_key.clone())])
}

/// Trusts only the vector's test key, with `now` = the vector timestamp.
fn options(v: &Vector) -> WebhookVerifyOptions {
    WebhookVerifyOptions {
        keys: Some(test_keys(v)),
        max_skew: MAX_WEBHOOK_SKEW,
        now: Some(at(&v.timestamp)),
    }
}

fn sha3_hex(bytes: &[u8]) -> String {
    Sha3_256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// The fixed-seed TEST key: FIPS 204 KeyGen_internal(xi = SHA3-256(label)).
fn test_signing_key() -> SigningKey<MlDsa65> {
    let seed = Sha3_256::digest(TEST_KEY_SEED_LABEL);
    let seed = ml_dsa::B32::try_from(seed.as_slice()).unwrap();
    SigningKey::<MlDsa65>::from_seed(&seed)
}

/// Signs a delivery the way security-monitoring-service does (FIPS 204
/// deterministic signing, empty context) and returns the signature header.
fn sign(webhook_id: &str, timestamp: &str, body: &[u8]) -> String {
    let mut message = format!("qnsi-webhook-v1\n{webhook_id}\n{timestamp}\n").into_bytes();
    message.extend_from_slice(body);
    let signature = test_signing_key()
        .expanded_key()
        .sign_deterministic(&message, &[])
        .unwrap();
    format!("ML-DSA-65={}", STANDARD.encode(signature.encode()))
}

/// A validly signed delivery of `body` under the vector's id and timestamp.
fn signed(v: &Vector, body: &[u8]) -> WebhookHeaders {
    WebhookHeaders {
        signature: Some(sign(&v.webhook_id, &v.timestamp, body)),
        ..headers(v)
    }
}

fn reason(result: Result<WebhookEvent, qnsi::WebhookError>) -> String {
    result.unwrap_err().reason
}

#[test]
fn test_vector_verifies_and_returns_the_typed_event() {
    let v = vector();
    let event = parse_webhook(&v.body, &headers(&v), &options(&v)).unwrap();
    assert_eq!(
        event,
        WebhookEvent {
            webhook_id: "6f1d3c1e-6b0e-4a59-9a39-1f2a9f0d6b7e".into(),
            event_id: "0b8f4f8e-2f5e-4a59-8f2d-3c1d9e6a7b10".into(),
            event_type: "security.threat.detected.v1".into(),
            occurred_at: "2026-12-13T09:29:58.000Z".into(),
            tenant_id: "00000000-0000-4000-8000-000000000001".into(),
            api_version: "2026-12-13".into(),
            payload: json!({"alertId": "a1", "severity": "high", "title": "Test alert"})
                .as_object()
                .unwrap()
                .clone(),
            key_id: "qnsi-webhook-test-vector".into(),
        }
    );
}

#[test]
fn rustcrypto_reproduces_the_noble_test_key_and_signature() {
    let v = vector();
    assert_eq!(sha3_hex(&v.public_key), v.public_key_sha3_256);
    assert_eq!(
        test_signing_key().verifying_key().encode().as_slice(),
        v.public_key.as_slice()
    );
    // FIPS 204 deterministic signing (rnd = 0) is byte-identical across both
    // independent implementations.
    assert_eq!(
        sign(&v.webhook_id, &v.timestamp, &v.body),
        v.signature_header
    );
}

#[test]
fn flipped_body_byte_fails() {
    let v = vector();
    let mut body = v.body.clone();
    body[10] ^= 1;
    assert_eq!(
        reason(parse_webhook(&body, &headers(&v), &options(&v))),
        "signature mismatch"
    );
}

#[test]
fn flipped_signature_byte_fails() {
    let v = vector();
    let mut signature = STANDARD
        .decode(v.signature_header.strip_prefix("ML-DSA-65=").unwrap())
        .unwrap();
    signature[0] ^= 1;
    let h = WebhookHeaders {
        signature: Some(format!("ML-DSA-65={}", STANDARD.encode(&signature))),
        ..headers(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &h, &options(&v))),
        "signature mismatch"
    );
}

#[test]
fn undecodable_signature_of_the_right_length_fails() {
    let v = vector();
    let h = WebhookHeaders {
        signature: Some(format!("ML-DSA-65={}", STANDARD.encode([0xffu8; 3309]))),
        ..headers(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &h, &options(&v))),
        "signature mismatch"
    );
}

#[test]
fn timestamp_and_id_are_bound_by_the_signature() {
    let v = vector();
    let h = WebhookHeaders {
        webhook_id: Some("another-delivery".into()),
        ..headers(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &h, &options(&v))),
        "signature mismatch"
    );
    let h = WebhookHeaders {
        timestamp: Some("2026-12-13T09:30:01.000Z".into()),
        ..headers(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &h, &options(&v))),
        "signature mismatch"
    );
}

#[test]
fn unknown_key_id_fails() {
    let v = vector();
    let h = WebhookHeaders {
        key_id: Some("qnsi-webhook-other".into()),
        ..headers(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &h, &options(&v))),
        "unknown signing key id \"qnsi-webhook-other\""
    );
}

#[test]
fn caller_keys_replace_the_default_set() {
    let v = vector();
    let h = WebhookHeaders {
        key_id: Some(PRODUCTION_WEBHOOK_KEY_ID.into()),
        ..headers(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &h, &options(&v))),
        "unknown signing key id \"qnsi-webhook-2026-12\""
    );
    // With the default set the test key id is not trusted.
    let defaults = WebhookVerifyOptions {
        now: Some(at(&v.timestamp)),
        ..WebhookVerifyOptions::default()
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &headers(&v), &defaults)),
        "unknown signing key id \"qnsi-webhook-test-vector\""
    );
}

#[test]
fn trusted_key_of_the_wrong_length_fails() {
    let v = vector();
    let opts = WebhookVerifyOptions {
        keys: Some(WebhookKeys::from([(v.key_id.clone(), vec![0u8; 1951])])),
        ..options(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &headers(&v), &opts)),
        "public key must be 1952 bytes"
    );
}

#[test]
fn signature_header_without_the_prefix_fails() {
    let v = vector();
    let bare = v.signature_header.strip_prefix("ML-DSA-65=").unwrap();
    for header in [
        bare.to_string(),
        format!("ML-DSA-87={bare}"),
        format!("sha256={bare}"),
    ] {
        let h = WebhookHeaders {
            signature: Some(header),
            ..headers(&v)
        };
        assert_eq!(
            reason(parse_webhook(&v.body, &h, &options(&v))),
            "signature header must start with 'ML-DSA-65='"
        );
    }
}

#[test]
fn signature_that_is_not_base64_fails() {
    let v = vector();
    let h = WebhookHeaders {
        signature: Some("ML-DSA-65=not base64!".into()),
        ..headers(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &h, &options(&v))),
        "signature is not valid base64"
    );
}

#[test]
fn signature_of_the_wrong_length_fails() {
    let v = vector();
    for len in [0usize, 3308, 3310] {
        let h = WebhookHeaders {
            signature: Some(format!("ML-DSA-65={}", STANDARD.encode(vec![7u8; len]))),
            ..headers(&v)
        };
        assert_eq!(
            reason(parse_webhook(&v.body, &h, &options(&v))),
            "signature must be 3309 bytes",
            "length {len}"
        );
    }
}

type RemoveHeader = fn(&mut WebhookHeaders);

#[test]
fn each_missing_required_header_fails() {
    let v = vector();
    let cases: [(RemoveHeader, &str); 4] = [
        (|h| h.webhook_id = None, "missing x-qnsi-webhook-id header"),
        (
            |h| h.timestamp = None,
            "missing x-qnsi-webhook-timestamp header",
        ),
        (|h| h.signature = None, "missing x-qnsi-signature header"),
        (
            |h| h.key_id = None,
            "missing x-qnsi-signature-key-id header",
        ),
    ];
    for (remove, expected) in cases {
        let mut h = headers(&v);
        remove(&mut h);
        assert_eq!(reason(parse_webhook(&v.body, &h, &options(&v))), expected);
    }
    assert_eq!(
        reason(parse_webhook(
            &v.body,
            &WebhookHeaders::default(),
            &options(&v)
        )),
        "missing x-qnsi-webhook-id header"
    );
}

#[test]
fn timestamp_outside_the_window_fails() {
    let v = vector();
    let signed_at = at(&v.timestamp);
    let late = WebhookVerifyOptions {
        now: Some(signed_at + Duration::minutes(5) + Duration::milliseconds(1)),
        ..options(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &headers(&v), &late)),
        "timestamp is too old"
    );
    let early = WebhookVerifyOptions {
        now: Some(signed_at - Duration::minutes(5) - Duration::milliseconds(1)),
        ..options(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &headers(&v), &early)),
        "timestamp is in the future"
    );
    // Exactly at the window edges is accepted.
    for now in [
        signed_at + Duration::minutes(5),
        signed_at - Duration::minutes(5),
    ] {
        let edge = WebhookVerifyOptions {
            now: Some(now),
            ..options(&v)
        };
        parse_webhook(&v.body, &headers(&v), &edge).unwrap();
    }
    // A tighter caller window applies.
    let tight = WebhookVerifyOptions {
        max_skew: Duration::seconds(1),
        now: Some(signed_at + Duration::seconds(2)),
        ..options(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &headers(&v), &tight)),
        "timestamp is too old"
    );
}

#[test]
fn timestamp_that_is_not_rfc3339_fails() {
    let v = vector();
    let h = WebhookHeaders {
        timestamp: Some("13/12/2026 09:30".into()),
        ..headers(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &h, &options(&v))),
        "timestamp is not RFC 3339"
    );
}

#[test]
fn default_clock_is_the_system_clock() {
    let v = vector();
    let now = Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let h = WebhookHeaders {
        timestamp: Some(now.clone()),
        signature: Some(sign(&v.webhook_id, &now, &v.body)),
        ..headers(&v)
    };
    let opts = WebhookVerifyOptions {
        keys: Some(test_keys(&v)),
        ..WebhookVerifyOptions::default()
    };
    assert_eq!(
        parse_webhook(&v.body, &h, &opts).unwrap().event_id,
        "0b8f4f8e-2f5e-4a59-8f2d-3c1d9e6a7b10"
    );
    // The vector itself is far outside the window of the real clock.
    assert_eq!(
        reason(parse_webhook(&v.body, &headers(&v), &opts)),
        "timestamp is too old"
    );
}

#[test]
fn event_type_header_must_match_the_body_when_present() {
    let v = vector();
    let h = WebhookHeaders {
        event_type: Some("security.threat.resolved.v1".into()),
        ..headers(&v)
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &h, &options(&v))),
        "event type header does not match the body"
    );
    let h = WebhookHeaders {
        event_type: None,
        ..headers(&v)
    };
    assert_eq!(
        parse_webhook(&v.body, &h, &options(&v)).unwrap().event_type,
        "security.threat.detected.v1"
    );
}

#[test]
fn validly_signed_bodies_that_are_not_qnsi_events_fail() {
    let v = vector();
    for (body, expected) in [
        (&b"[1,2,3]"[..], "body is not a JSON object"),
        (&b"\"text\""[..], "body is not a JSON object"),
        (&b"{\"event_type\":"[..], "body is not valid JSON"),
        (&br#"{"event_id":"e1"}"#[..], "missing event_type"),
        (
            &br#"{"event_type":7,"event_id":"e1"}"#[..],
            "missing event_type",
        ),
        (
            &br#"{"event_type":"security.threat.detected.v1"}"#[..],
            "missing event_id",
        ),
    ] {
        assert_eq!(
            reason(parse_webhook(body, &signed(&v, body), &options(&v))),
            expected,
            "body {}",
            String::from_utf8_lossy(body)
        );
    }
}

#[test]
fn optional_body_fields_default_to_empty() {
    let v = vector();
    for body in [
        &br#"{"event_type":"security.threat.detected.v1","event_id":"e1"}"#[..],
        &br#"{"event_type":"security.threat.detected.v1","event_id":"e1","payload":[1],"tenant_id":3}"#[..],
    ] {
        let event = parse_webhook(body, &signed(&v, body), &options(&v)).unwrap();
        assert_eq!(event.event_id, "e1");
        assert_eq!(event.occurred_at, "");
        assert_eq!(event.tenant_id, "");
        assert_eq!(event.api_version, "");
        assert!(event.payload.is_empty());
        assert_eq!(event.key_id, "qnsi-webhook-test-vector");
    }
}

#[test]
fn default_key_set_is_exactly_the_pinned_production_key() {
    let keys = default_webhook_keys();
    assert_eq!(
        keys.keys().collect::<Vec<_>>(),
        vec!["qnsi-webhook-2026-12"]
    );
    assert_eq!(PRODUCTION_WEBHOOK_KEY_ID, "qnsi-webhook-2026-12");
    let key = &keys[PRODUCTION_WEBHOOK_KEY_ID];
    assert_eq!(key.len(), 1952);
    assert_eq!(sha3_hex(key), PRODUCTION_KEY_SHA3_256);
}

#[test]
fn production_key_does_not_verify_the_test_vector() {
    let v = vector();
    let h = WebhookHeaders {
        key_id: Some(PRODUCTION_WEBHOOK_KEY_ID.into()),
        ..headers(&v)
    };
    let defaults = WebhookVerifyOptions {
        now: Some(at(&v.timestamp)),
        ..WebhookVerifyOptions::default()
    };
    assert_eq!(
        reason(parse_webhook(&v.body, &h, &defaults)),
        "signature mismatch"
    );
}

#[test]
fn headers_are_collected_case_insensitively() {
    let v = vector();
    let h = WebhookHeaders::from_pairs([
        ("Content-Type", "application/json"),
        ("X-QNSI-Webhook-Id", ""),
        ("X-QNSI-Webhook-Id", v.webhook_id.as_str()),
        ("x-qnsi-webhook-id", "ignored-duplicate"),
        ("X-QNSI-WEBHOOK-TIMESTAMP", v.timestamp.as_str()),
        ("x-qnsi-event-type", v.event_type.as_str()),
        ("X-Qnsi-Signature-Key-Id", v.key_id.as_str()),
        ("X-QNSI-Signature", v.signature_header.as_str()),
    ]);
    assert_eq!(h, headers(&v));
    parse_webhook(&v.body, &h, &options(&v)).unwrap();

    let only_empty = WebhookHeaders::from_pairs([(WEBHOOK_TIMESTAMP_HEADER, "")]);
    assert_eq!(only_empty, WebhookHeaders::default());
}

#[test]
fn public_constants_match_the_wire_format() {
    assert_eq!(WEBHOOK_SIGNATURE_ALGORITHM, "ML-DSA-65");
    assert_eq!(WEBHOOK_ID_HEADER, "x-qnsi-webhook-id");
    assert_eq!(WEBHOOK_TIMESTAMP_HEADER, "x-qnsi-webhook-timestamp");
    assert_eq!(WEBHOOK_EVENT_TYPE_HEADER, "x-qnsi-event-type");
    assert_eq!(WEBHOOK_KEY_ID_HEADER, "x-qnsi-signature-key-id");
    assert_eq!(WEBHOOK_SIGNATURE_HEADER, "x-qnsi-signature");
    assert_eq!(MAX_WEBHOOK_SKEW, Duration::minutes(5));
}

#[test]
fn webhook_errors_convert_into_the_sdk_error() {
    let v = vector();
    let err: Error = parse_webhook(b"{}", &headers(&v), &options(&v))
        .unwrap_err()
        .into();
    assert!(matches!(err, Error::Webhook(_)));
    assert_eq!(err.to_string(), "qnsi: webhook error: signature mismatch");
}

/// The README integration pattern: collect headers from an `http::HeaderMap`
/// (re-exported by reqwest; axum uses the same type).
#[test]
fn headers_from_an_http_header_map_verify() {
    use reqwest::header::{HeaderMap, HeaderValue};
    let v = vector();
    let mut map = HeaderMap::new();
    for (name, value) in [
        ("X-QNSI-Webhook-Id", &v.webhook_id),
        ("X-QNSI-Webhook-Timestamp", &v.timestamp),
        ("X-QNSI-Event-Type", &v.event_type),
        ("X-QNSI-Signature-Key-Id", &v.key_id),
        ("X-QNSI-Signature", &v.signature_header),
    ] {
        map.insert(name, HeaderValue::from_str(value).unwrap());
    }
    let h = WebhookHeaders::from_pairs(
        map.iter()
            .filter_map(|(name, value)| Some((name.as_str(), value.to_str().ok()?))),
    );
    assert_eq!(
        parse_webhook(&v.body, &h, &options(&v)).unwrap().webhook_id,
        v.webhook_id
    );
}
