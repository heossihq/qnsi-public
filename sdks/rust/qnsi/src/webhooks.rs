//! QNSI webhook verification and typed event parsing.
//!
//! QNSI signs every webhook delivery with ML-DSA-65 (FIPS 204, pure mode, empty
//! context). The signature covers the delivery id, the timestamp and the exact
//! body bytes:
//!
//! ```text
//! "qnsi-webhook-v1" LF X-QNSI-Webhook-Id LF X-QNSI-Webhook-Timestamp LF <raw body>
//! ```
//!
//! Verification uses the published public key, so a receiver holds nothing
//! secret and a leaked receiver configuration cannot forge a delivery. Always
//! pass the **raw request bytes**: the body is parsed as JSON only after the
//! signature has verified.
//!
//! The verifier is always compiled; it does not depend on the optional
//! `crypto` feature. ML-DSA-65 verification comes from the RustCrypto
//! `ml-dsa` crate, which is a required dependency of this crate.

use std::collections::BTreeMap;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::{DateTime, Duration, Utc};
use ml_dsa::{EncodedSignature, EncodedVerifyingKey, MlDsa65, Signature, VerifyingKey};

use crate::errors::WebhookError;

/// Default replay-protection window for [`parse_webhook`]: 5 minutes.
pub const MAX_WEBHOOK_SKEW: Duration = Duration::minutes(5);

/// The only signature algorithm QNSI webhook deliveries use.
pub const WEBHOOK_SIGNATURE_ALGORITHM: &str = "ML-DSA-65";

/// Header carrying the delivery id. It is the same on every retry; use it to
/// de-duplicate deliveries.
pub const WEBHOOK_ID_HEADER: &str = "x-qnsi-webhook-id";
/// Header carrying the ISO-8601 UTC signing timestamp.
pub const WEBHOOK_TIMESTAMP_HEADER: &str = "x-qnsi-webhook-timestamp";
/// Header carrying the event type.
pub const WEBHOOK_EVENT_TYPE_HEADER: &str = "x-qnsi-event-type";
/// Header carrying the id of the key that signed the delivery.
pub const WEBHOOK_KEY_ID_HEADER: &str = "x-qnsi-signature-key-id";
/// Header carrying `ML-DSA-65=<standard base64 signature>`.
pub const WEBHOOK_SIGNATURE_HEADER: &str = "x-qnsi-signature";

/// Key id of the QNSI production webhook signing key.
pub const PRODUCTION_WEBHOOK_KEY_ID: &str = "qnsi-webhook-2026-12";

/// The QNSI production webhook public key (ML-DSA-65, 1952 bytes, standard
/// base64). Its SHA3-256 fingerprint is
/// `13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5`, as
/// published at <https://docs.qnsi.heossi.com/integrations/webhooks> and served
/// by `GET /proxy/security/v1/webhooks/signing-keys`.
const PRODUCTION_WEBHOOK_PUBLIC_KEY_B64: &str = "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";

const SIGNATURE_PREFIX: &str = "ML-DSA-65=";
const SIGNATURE_BYTES: usize = 3309;
const PUBLIC_KEY_BYTES: usize = 1952;
const MESSAGE_VERSION: &str = "qnsi-webhook-v1";

/// Trusted webhook public keys: key id to raw ML-DSA-65 public key bytes.
pub type WebhookKeys = BTreeMap<String, Vec<u8>>;

/// The default trusted key set: exactly the QNSI production webhook key
/// [`PRODUCTION_WEBHOOK_KEY_ID`].
pub fn default_webhook_keys() -> WebhookKeys {
    let key = STANDARD
        .decode(PRODUCTION_WEBHOOK_PUBLIC_KEY_B64)
        .expect("embedded production webhook key is valid base64");
    WebhookKeys::from([(PRODUCTION_WEBHOOK_KEY_ID.to_string(), key)])
}

/// The QNSI webhook headers of one delivery. Build it with
/// [`WebhookHeaders::from_pairs`] from your framework's header map, or fill the
/// fields directly. An absent header is `None`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WebhookHeaders {
    /// `X-QNSI-Webhook-Id`.
    pub webhook_id: Option<String>,
    /// `X-QNSI-Webhook-Timestamp`.
    pub timestamp: Option<String>,
    /// `X-QNSI-Event-Type`.
    pub event_type: Option<String>,
    /// `X-QNSI-Signature-Key-Id`.
    pub key_id: Option<String>,
    /// `X-QNSI-Signature`.
    pub signature: Option<String>,
}

impl WebhookHeaders {
    /// Collects the QNSI webhook headers from `(name, value)` pairs. Names are
    /// matched case-insensitively, other headers are ignored, an empty value
    /// counts as absent, and the first non-empty value of a repeated header wins.
    pub fn from_pairs<I, K, V>(pairs: I) -> Self
    where
        I: IntoIterator<Item = (K, V)>,
        K: AsRef<str>,
        V: AsRef<str>,
    {
        let mut headers = Self::default();
        for (name, value) in pairs {
            let slot = match name.as_ref().to_ascii_lowercase().as_str() {
                WEBHOOK_ID_HEADER => &mut headers.webhook_id,
                WEBHOOK_TIMESTAMP_HEADER => &mut headers.timestamp,
                WEBHOOK_EVENT_TYPE_HEADER => &mut headers.event_type,
                WEBHOOK_KEY_ID_HEADER => &mut headers.key_id,
                WEBHOOK_SIGNATURE_HEADER => &mut headers.signature,
                _ => continue,
            };
            let value = value.as_ref();
            if slot.is_none() && !value.is_empty() {
                *slot = Some(value.to_string());
            }
        }
        headers
    }
}

/// Options for [`parse_webhook`].
#[derive(Debug, Clone)]
pub struct WebhookVerifyOptions {
    /// Trusted keys. `None` trusts [`default_webhook_keys`]. When set, ONLY
    /// these keys are trusted; they are not merged with the default set.
    pub keys: Option<WebhookKeys>,
    /// Maximum accepted distance between `now` and the signing timestamp.
    pub max_skew: Duration,
    /// The reference time. `None` uses the system clock.
    pub now: Option<DateTime<Utc>>,
}

impl Default for WebhookVerifyOptions {
    fn default() -> Self {
        Self {
            keys: None,
            max_skew: MAX_WEBHOOK_SKEW,
            now: None,
        }
    }
}

/// A verified QNSI webhook event.
#[derive(Debug, Clone, PartialEq)]
pub struct WebhookEvent {
    /// `X-QNSI-Webhook-Id`: the delivery id, the same on every retry.
    pub webhook_id: String,
    pub event_id: String,
    pub event_type: String,
    /// `occurred_at` from the body, empty if absent.
    pub occurred_at: String,
    /// `tenant_id` from the body, empty if absent.
    pub tenant_id: String,
    /// `api_version` from the body, empty if absent.
    pub api_version: String,
    /// `payload` from the body, empty if absent or not an object.
    pub payload: serde_json::Map<String, serde_json::Value>,
    /// The id of the key that signed the delivery.
    pub key_id: String,
}

fn fail(reason: impl Into<String>) -> WebhookError {
    WebhookError {
        reason: reason.into(),
    }
}

fn require<'a>(value: &'a Option<String>, name: &str) -> Result<&'a str, WebhookError> {
    value
        .as_deref()
        .ok_or_else(|| fail(format!("missing {name} header")))
}

/// Verify a QNSI webhook delivery and return the typed event.
///
/// Fails closed with a [`WebhookError`] naming the reason, checked in this
/// order: a missing id, timestamp, signature or key id header; an unknown
/// signing key id; a signature header without the `ML-DSA-65=` prefix, not
/// valid base64, or not 3309 bytes; a timestamp that is not RFC 3339 or is
/// outside `max_skew`; a signature that does not verify; and finally a body
/// that is not a JSON object with string `event_type` and `event_id`, or whose
/// `event_type` differs from the `X-QNSI-Event-Type` header when present.
pub fn parse_webhook(
    body: &[u8],
    headers: &WebhookHeaders,
    options: &WebhookVerifyOptions,
) -> Result<WebhookEvent, WebhookError> {
    let webhook_id = require(&headers.webhook_id, WEBHOOK_ID_HEADER)?;
    let timestamp = require(&headers.timestamp, WEBHOOK_TIMESTAMP_HEADER)?;
    let signature_header = require(&headers.signature, WEBHOOK_SIGNATURE_HEADER)?;
    let key_id = require(&headers.key_id, WEBHOOK_KEY_ID_HEADER)?;

    let default_keys;
    let keys = match &options.keys {
        Some(keys) => keys,
        None => {
            default_keys = default_webhook_keys();
            &default_keys
        }
    };
    let public_key = keys
        .get(key_id)
        .ok_or_else(|| fail(format!("unknown signing key id {key_id:?}")))?;
    let encoded_key = EncodedVerifyingKey::<MlDsa65>::try_from(public_key.as_slice())
        .map_err(|_| fail(format!("public key must be {PUBLIC_KEY_BYTES} bytes")))?;

    let signature_b64 = signature_header
        .strip_prefix(SIGNATURE_PREFIX)
        .ok_or_else(|| {
            fail(format!(
                "signature header must start with '{SIGNATURE_PREFIX}'"
            ))
        })?;
    let signature = STANDARD
        .decode(signature_b64)
        .map_err(|_| fail("signature is not valid base64"))?;
    let encoded_signature = EncodedSignature::<MlDsa65>::try_from(signature.as_slice())
        .map_err(|_| fail(format!("signature must be {SIGNATURE_BYTES} bytes")))?;

    let signed_at = DateTime::parse_from_rfc3339(timestamp)
        .map_err(|_| fail("timestamp is not RFC 3339"))?
        .with_timezone(&Utc);
    let delta = options.now.unwrap_or_else(Utc::now) - signed_at;
    if delta > options.max_skew {
        return Err(fail("timestamp is too old"));
    }
    if -delta > options.max_skew {
        return Err(fail("timestamp is in the future"));
    }

    let mut message = Vec::with_capacity(
        MESSAGE_VERSION.len() + webhook_id.len() + timestamp.len() + 3 + body.len(),
    );
    message.extend_from_slice(format!("{MESSAGE_VERSION}\n{webhook_id}\n{timestamp}\n").as_bytes());
    message.extend_from_slice(body);
    let verifying_key = VerifyingKey::<MlDsa65>::decode(&encoded_key);
    let verified = Signature::<MlDsa65>::decode(&encoded_signature)
        .is_some_and(|sig| verifying_key.verify_with_context(&message, &[], &sig));
    if !verified {
        return Err(fail("signature mismatch"));
    }

    let raw: serde_json::Value =
        serde_json::from_slice(body).map_err(|_| fail("body is not valid JSON"))?;
    let obj = raw
        .as_object()
        .ok_or_else(|| fail("body is not a JSON object"))?;
    let text = |key: &str| {
        obj.get(key)
            .and_then(serde_json::Value::as_str)
            .map(str::to_string)
    };
    let event_type = text("event_type").ok_or_else(|| fail("missing event_type"))?;
    let event_id = text("event_id").ok_or_else(|| fail("missing event_id"))?;
    if headers
        .event_type
        .as_deref()
        .is_some_and(|header| header != event_type)
    {
        return Err(fail("event type header does not match the body"));
    }
    let payload = obj
        .get("payload")
        .and_then(serde_json::Value::as_object)
        .cloned()
        .unwrap_or_default();

    Ok(WebhookEvent {
        webhook_id: webhook_id.to_string(),
        event_id,
        event_type,
        occurred_at: text("occurred_at").unwrap_or_default(),
        tenant_id: text("tenant_id").unwrap_or_default(),
        api_version: text("api_version").unwrap_or_default(),
        payload,
        key_id: key_id.to_string(),
    })
}
