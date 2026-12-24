//! # qnsi - Rust SDK for the Quantum-Native Security Infrastructure
//!
//! Typed Rust client for QNSI - post-quantum cryptography (ML-KEM, ML-DSA,
//! SLH-DSA), PQC-encrypted vault, server-side KMS,
//! and immutable audit trails. Same wire contracts as the official
//! `@heossihq/qnsi` TypeScript SDK, the `qnsi` Python SDK, and the
//! `github.com/heossihq/qnsi-public/sdks/go/qnsi` Go SDK - pick whichever
//! language fits your stack and the byte-for-byte outputs round-trip.
//!
//! ## Quick start
//!
//! ```no_run
//! use qnsi::{Client, ClientOptions};
//! use qnsi::vault::CreateSecretRequest;
//! use base64::{engine::general_purpose::STANDARD, Engine};
//!
//! # async fn run() -> Result<(), qnsi::Error> {
//! let c = Client::new(ClientOptions::with_api_key(std::env::var("QNSP_API_KEY").unwrap()))?;
//! let secret = c.vault().create_secret(CreateSecretRequest {
//!     name: "openai-api-key".into(),
//!     payload_b64: STANDARD.encode(b"sk-..."),
//!     algorithm: Some("ml-kem-768".into()),
//!     metadata: None,
//! }, None).await?;
//! # Ok(())
//! # }
//! ```
//!
//! Sign up for a free QNSI account at <https://platform.qnsi.heossi.com/sign-in>.
//!
//! ## Local PQC primitives
//!
//! The optional `crypto` feature unlocks the [`crypto`] module: FIPS 203
//! ML-KEM, FIPS 204 ML-DSA and FIPS 205 SLH-DSA from the pure-Rust RustCrypto
//! `ml-kem`, `ml-dsa` and `slh-dsa` crates, under the same algorithm names as
//! the rest of the QNSI ecosystem. Add it with
//! `cargo add qnsi --features crypto`; no C toolchain or native library is
//! needed. Until 0.3.x this feature wrapped the `oqs` crate, whose newest
//! release still vendors liboqs 0.13.0; 0.4.0 replaced it (2026-12-11).

mod activation;
mod errors;
mod service_client;
mod webhooks;

pub mod access;
pub mod ai;
pub mod audit;
pub mod auth;
pub mod billing;
pub mod crypto_inventory;
pub mod kms;
pub mod search;
pub mod storage;
pub mod surface;
pub mod tenant;
pub mod vault;

#[cfg(feature = "crypto")]
pub mod crypto;

pub use activation::{Activation, ActivationResult};
pub use errors::{ApiError, AuthError, Error, NetworkError, WebhookError};
pub use webhooks::{
    default_webhook_keys, parse_webhook, WebhookEvent, WebhookHeaders, WebhookKeys,
    WebhookVerifyOptions, MAX_WEBHOOK_SKEW, PRODUCTION_WEBHOOK_KEY_ID, WEBHOOK_EVENT_TYPE_HEADER,
    WEBHOOK_ID_HEADER, WEBHOOK_KEY_ID_HEADER, WEBHOOK_SIGNATURE_ALGORITHM,
    WEBHOOK_SIGNATURE_HEADER, WEBHOOK_TIMESTAMP_HEADER,
};

use std::sync::Arc;

const DEFAULT_BASE_URL: &str = "https://api.qnsi.heossi.com";
pub(crate) const SDK_ID: &str = "qnsi-rust";
pub(crate) const SDK_VERSION: &str = env!("CARGO_PKG_VERSION");
const USER_AGENT: &str = concat!("qnsi-rust/", env!("CARGO_PKG_VERSION"));

/// Configuration for [`Client::new`].
#[derive(Debug, Clone)]
pub struct ClientOptions {
    /// API key issued from the QNSI cloud portal.
    pub api_key: String,
    /// Edge-gateway URL. Defaults to production.
    pub base_url: String,
    /// Per-request timeout in seconds. Defaults to 15.
    pub timeout_seconds: u64,
}

impl ClientOptions {
    /// Convenience constructor that defaults `base_url` to production and
    /// `timeout_seconds` to 15.
    pub fn with_api_key(api_key: impl Into<String>) -> Self {
        Self {
            api_key: api_key.into(),
            base_url: DEFAULT_BASE_URL.to_string(),
            timeout_seconds: 15,
        }
    }
}

/// Top-level QNSI SDK entry point.
///
/// Holds one HTTP connection pool and one [`Activation`] cache; the
/// sub-clients ([`vault::Client`], [`kms::Client`], [`audit::Client`])
/// share both. `Client` is `Clone`-cheap via internal `Arc` sharing.
#[derive(Clone, Debug)]
pub struct Client {
    activation: Arc<Activation>,
    http: reqwest::Client,
    auth: auth::Client,
}

impl Client {
    /// Construct a new client from [`ClientOptions`]. The activation
    /// handshake runs lazily on first service call; call
    /// [`Client::ensure_activated`] to surface API-key errors at startup.
    pub fn new(opts: ClientOptions) -> Result<Self, Error> {
        Self::with_user_agent(opts, USER_AGENT)
    }

    /// [`Client::new`] with an explicit User-Agent, so the HTTP-client
    /// construction failure path is exercised by a test.
    fn with_user_agent(opts: ClientOptions, user_agent: &str) -> Result<Self, Error> {
        if opts.api_key.trim().is_empty() {
            return Err(Error::Auth(AuthError {
                code: None,
                message: "api_key is required (sign up at https://platform.qnsi.heossi.com/sign-in)"
                    .into(),
            }));
        }
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(opts.timeout_seconds))
            // A User-Agent is REQUIRED: the edge WAF (AWSManagedRulesCommonRuleSet
            // NoUserAgent_HEADER) blocks UA-less requests with 403. reqwest sets none
            // by default, so without this every SDK call is blocked at the edge.
            .user_agent(user_agent)
            .build()
            .map_err(|e| {
                Error::Network(NetworkError {
                    op: "build".into(),
                    url: opts.base_url.clone(),
                    cause: e.to_string(),
                })
            })?;
        let activation = Arc::new(Activation::new(opts.api_key, opts.base_url, http.clone()));
        let auth = auth::Client::new(activation.clone(), http.clone());
        Ok(Self {
            activation,
            http,
            auth,
        })
    }

    /// Vault subclient - PQC-encrypted secret storage.
    pub fn vault(&self) -> vault::Client {
        vault::Client::new(self.activation.clone(), self.http.clone())
    }

    /// KMS subclient - server-side PQC keys.
    pub fn kms(&self) -> kms::Client {
        kms::Client::new(self.activation.clone(), self.http.clone())
    }

    /// Audit subclient - immutable, hash-chained event log.
    pub fn audit(&self) -> audit::Client {
        audit::Client::new(self.activation.clone(), self.http.clone())
    }

    /// Auth subclient - password login, JWT session refresh/revocation, MFA,
    /// and risk-based authentication. Cloned so the cached login session is
    /// SHARED across calls (inner state is `Arc<Mutex<…>>`): `auth().login(...)`
    /// then later `auth().revoke(...)` / `auth().mfa_*` reuse the same session.
    pub fn auth(&self) -> auth::Client {
        self.auth.clone()
    }

    /// Tenant subclient - tenant CRUD, crypto-policy management,
    /// onboarding, quotas, health.
    pub fn tenant(&self) -> tenant::Client {
        tenant::Client::new(self.activation.clone(), self.http.clone())
    }

    /// Access-control subclient - RBAC roles and permissions.
    pub fn access(&self) -> access::Client {
        access::Client::new(self.activation.clone(), self.http.clone())
    }

    /// Billing subclient - entitlements, usage meters, invoices.
    pub fn billing(&self) -> billing::Client {
        billing::Client::new(self.activation.clone(), self.http.clone())
    }

    /// Crypto-inventory subclient - Cryptographic Bill of Materials.
    pub fn crypto_inventory(&self) -> crypto_inventory::Client {
        crypto_inventory::Client::new(self.activation.clone(), self.http.clone())
    }

    /// Storage subclient - PQC-encrypted object storage with SSE-X.
    pub fn storage(&self) -> storage::Client {
        storage::Client::new(self.activation.clone(), self.http.clone())
    }

    /// Search subclient - encrypted vector search.
    pub fn search(&self) -> search::Client {
        search::Client::new(self.activation.clone(), self.http.clone())
    }

    /// AI subclient - model registry, AI workloads with enclave
    /// attestation, inference, bias / prompt-injection monitoring.
    pub fn ai(&self) -> ai::Client {
        ai::Client::new(self.activation.clone(), self.http.clone())
    }

    /// Force the activation handshake to run now. Surfaces invalid-API-key
    /// errors at startup rather than on the first service call.
    pub async fn ensure_activated(&self) -> Result<ActivationResult, Error> {
        self.activation.get().await
    }

    /// Tenant ID resolved by activation. Triggers activation on first call.
    pub async fn tenant_id(&self) -> Result<String, Error> {
        Ok(self.activation.get().await?.tenant_id)
    }

    /// Plan tier resolved by activation.
    pub async fn tier(&self) -> Result<String, Error> {
        Ok(self.activation.get().await?.tier)
    }

    /// Tier limits dict from activation.
    pub async fn limits(&self) -> Result<serde_json::Map<String, serde_json::Value>, Error> {
        Ok(self.activation.get().await?.limits)
    }

    /// Whether the tenant's plan enables a billing-side boolean feature.
    pub async fn has_feature(&self, feature: &str) -> Result<bool, Error> {
        let limits = self.limits().await?;
        Ok(limits
            .get(feature)
            .and_then(|v| v.as_bool())
            .unwrap_or(false))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn options(api_key: &str) -> ClientOptions {
        ClientOptions {
            api_key: api_key.into(),
            base_url: "https://api.qnsi.test".into(),
            timeout_seconds: 1,
        }
    }

    #[test]
    fn client_construction_validates_key_and_http_configuration() {
        assert_eq!(USER_AGENT, format!("qnsi-rust/{SDK_VERSION}"));
        assert!(Client::with_user_agent(options("key"), USER_AGENT).is_ok());
        assert_eq!(
            Client::with_user_agent(options(" "), USER_AGENT)
                .unwrap_err()
                .to_string(),
            "qnsi: auth error: api_key is required (sign up at https://platform.qnsi.heossi.com/sign-in)"
        );
        // A header value cannot contain a line break, so reqwest refuses to
        // build the HTTP client; that refusal must surface as a NetworkError.
        assert_eq!(
            Client::with_user_agent(options("key"), "qnsi\nrust")
                .unwrap_err()
                .to_string(),
            "qnsi: network error on build https://api.qnsi.test: builder error"
        );
    }
}
