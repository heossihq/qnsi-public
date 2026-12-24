# Changelog

All notable changes to the QNSI Rust SDK (`qnsi` on crates.io) will be documented here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Removed

- The bundled operation catalog (`surface-operations.json`) drops the 14 legacy KMS archive and escrow write operations, from 947 to 933 entries: `POST /kms/v1/keys/:keyId/archive`, `POST /kms/v1/archived-keys/:archivedKeyId/access`, `DELETE /kms/v1/archived-keys/expired`, `POST /kms/v1/recovery-requests` and its `/:requestId/approve`, `/reject` and `/execute`, `POST /kms/v1/escrow/keys`, `POST /kms/v1/escrow/policies`, `PATCH /kms/v1/escrow/policies/:policyId`, and `POST /kms/v1/escrow/recovery/initiate`, `/submit-share`, `/approve` and `/execute`. kms-service answered all of them with `410 NOT_RECOVERABLE` from 2026-07-26 and deleted them on 2026-12-15 (they now answer 404). Use the `/kms/v2/custody` operations instead; the legacy `GET` operations remain.

## [0.5.0] - 2026-12-13

**Breaking release.** Published to crates.io on 2026-12-14. 0.4.0 was never published.

### Changed (breaking)

- Webhook verification is now ML-DSA-65 (FIPS 204, pure mode, empty context), matching what QNSI actually sends. The signed message is `"qnsi-webhook-v1" LF X-QNSI-Webhook-Id LF X-QNSI-Webhook-Timestamp LF <raw body>`, and the signature header is `X-QNSI-Signature: ML-DSA-65=<base64>` with the key named by `X-QNSI-Signature-Key-Id`.
- `parse_webhook(body, &WebhookHeaders, &WebhookVerifyOptions)` replaces the old HMAC signature. It checks, in order and failing closed: required headers, trusted key id, signature prefix/base64/3309-byte length, RFC 3339 timestamp within `max_skew` (default 5 minutes), ML-DSA-65 signature, then the JSON event shape and the `X-QNSI-Event-Type` header.
- `WebhookEvent` now carries `webhook_id`, `event_id`, `event_type`, `occurred_at`, `tenant_id`, `api_version`, `payload` and `key_id`.
- The SDK sends the `x-qnsi-tenant-id` header on session-authenticated auth requests (was `x-qnsp-tenant-id`).
- Activation reports `sdkId = "qnsi-rust"` (was `"qnsp-rust"`).

### Added

- `WebhookHeaders` (with case-insensitive `from_pairs`), `WebhookVerifyOptions`, `WebhookKeys`, `default_webhook_keys()`, `PRODUCTION_WEBHOOK_KEY_ID`, `WEBHOOK_SIGNATURE_ALGORITHM` and the `WEBHOOK_*_HEADER` name constants.
- The production webhook public key `qnsi-webhook-2026-12` (SHA3-256 `13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5`) is embedded as the default trusted key set. A caller key map replaces it entirely; the two are never merged.
- `tests/webhook-test-vector.json`, the shared fixed-seed QNSI SDK test vector, verified with the RustCrypto `ml-dsa` crate.

### Removed

- The HMAC-SHA-256 `sha256=` shared-secret verifier `verify_webhook_signature`. No QNSI delivery was ever signed that way.
- The `hmac`, `sha2` and `hex` dependencies, which only that verifier used.

### Features and dependencies

- `ml-dsa` 0.1.3 is now a required dependency (no default features), so the always-compiled webhook verifier can never build without ML-DSA. The `crypto` feature enables its `alloc` and `rand_core` features for key generation and signing; webhook verification needs no feature.

## [0.4.0] - 2026-12-11

Not published to crates.io.

### Changed

- `qnsi::crypto` (feature `crypto`) moved from the `oqs` 0.11 wrapper (vendored liboqs 0.13.0) to the pure-Rust RustCrypto `ml-kem`, `ml-dsa` and `slh-dsa` crates. Only FIPS 203, 204 and 205 algorithms are offered; names of pre-standard or retired schemes fail closed with `CryptoError::UnknownAlgorithm`.

## [0.3.1] - 2026-08-18

**Metadata only. No code changes.**

### Changed

- `homepage` now points at the canonical product site `https://qnsi.heossi.com` instead of the console, matching npm and Maven Central.
- `repository` is published correctly as `https://github.com/heossihq/qnsi-public`. The 0.3.0 release carried `heossi-hq` (hyphenated), an organisation that does not exist; GitHub 301-redirected it to the real repository, so it resolved for users but advertised a name we do not own.

## [0.2.0] - 2026-04-30

**Full-parity release.** Adds the two customer-facing service modules that were missing in 0.1.0, bringing the Rust SDK to feature parity with the TypeScript family (11 service modules total).

### Added

- `qnsi::auth` - `Client` with `login`, `refresh_token`, `revoke`, WebAuthn passkey lifecycle (register/authenticate start+complete, list, delete), `mfa_challenge`/`mfa_verify`, `federate_saml`/`federate_oidc`, `evaluate_risk`, `list_risk_policies`. Wraps `services/auth-service` (`/auth/v1`).
- `qnsi::ai` - `Client` with model registry (`register_model`, `list_models`, `get_model`, `update_model`, `activate_model`, `deploy_model`), workloads (`submit_workload`, `get_workload`, `list_workloads`, `cancel_workload`) with enclave-attestation metadata, `invoke_inference`, `register_artifact`. Wraps `services/ai-orchestrator` (`/ai/v1`).
- Top-level `Client::auth()` and `Client::ai()` accessors.

### Changed

- Activation handshake reports `sdkVersion="0.2.0"` (was `0.1.0`).

## [0.1.0] - 2026-04-30

Initial release. The SDK is general-purpose - every QNSP customer uses the same shape, with no per-partner crates.

### Added

- `qnsi::Client` with `vault()`, `kms()`, `audit()`, `tenant()`, `access()`, `billing()`, `crypto_inventory()`, `storage()`, `search()` accessors over a shared activation cache and `reqwest::Client` connection pool.
- `qnsi::vault::Client` - `create_secret`, `get_secret`, `get_secret_version`, `rotate_secret`, `delete_secret`, `list_secret_versions`.
- `qnsi::kms::Client` - `create_key`, `list_keys`, `get_key`, `rotate_key`, `delete_key`, `sign`, `verify`, `wrap`, `unwrap_`.
- `qnsi::audit::Client` - `log_event`, `ingest_events` (batch), `list_events`.
- `qnsi::tenant::Client` - tenant CRUD, crypto-policy management, quotas, health snapshots.
- `qnsi::access::Client` - RBAC roles, role assignments, `check_permission`.
- `qnsi::billing::Client` - `get_entitlements`, usage-meter ingest, invoice listing, credit-balance lookup.
- `qnsi::crypto_inventory::Client` - Cryptographic Bill of Materials: asset listing, discovery runs, PQC readiness score.
- `qnsi::storage::Client` - PQC-encrypted object storage (SSE-X): `put_object`, `get_object`, `delete_object`, `list_objects`, `list_buckets`.
- `qnsi::search::Client` - encrypted vector search: index lifecycle, `upsert_vectors`, `query`.
- `qnsi::crypto` (feature-gated on `crypto`) - local PQC primitives wrapping `oqs` 0.11. Covers ML-KEM (FIPS 203), ML-DSA (FIPS 204), SLH-DSA (FIPS 205), Falcon, plus BIKE, FrodoKEM, Classic-McEliece, MAYO, CROSS. HQC is omitted from Rust until liboqs-rust exposes the liboqs 0.16.0 HQC-1/3/5 identifiers. Algorithm names mirror `@heossihq/qnsp-cryptography` (TypeScript), `qnsp.crypto` (Python), and `qnsp/crypto` (Go).
- `qnsi::Activation` - one-shot handshake against `/billing/v1/sdk/activate` with `sdkId="qnsp-rust"`, cached with a 60 s near-expiry buffer.
- `qnsi::parse_webhook` and `qnsi::verify_webhook_signature` - HMAC-SHA-256 verify, replay protection (`qnsi::MAX_WEBHOOK_SKEW = chrono::Duration::minutes(5)`), typed `qnsi::WebhookEvent`.
- Top-level introspection: `Client::tenant_id`, `Client::tier`, `Client::limits`, `Client::has_feature`.
- Typed errors: `qnsi::Error` enum wrapping `NetworkError`, `AuthError`, `ApiError`, `WebhookError` with `thiserror`-derived `Display`/`Debug`.

### Notes

- The crypto feature delegates to `oqs-sys`, which builds `liboqs` from source via `cmake`. A C toolchain plus `cmake` are required at build time.
- The base crate (without `crypto`) has no native dependency.
