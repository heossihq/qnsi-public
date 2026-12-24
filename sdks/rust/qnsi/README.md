# qnsi - Rust SDK for the Quantum-Native Security Infrastructure

[![Crates.io](https://img.shields.io/crates/v/qnsi.svg)](https://crates.io/crates/qnsi)
[![docs.rs](https://docs.rs/qnsi/badge.svg)](https://docs.rs/qnsi)
[![License](https://img.shields.io/crates/l/qnsi.svg)](./LICENSE)

Async Rust client for QNSI with service convenience APIs, optional local PQC
primitives (FIPS 203/204/205, pure Rust), and webhook verification. Language SDKs are independently
versioned; complete wire-schema parity and production acceptance require separate
evidence.

> **Free tier available.** Free-forever account at <https://platform.qnsi.heossi.com/sign-in> - 60-second signup, no credit card. Includes 10 GB PQC storage, 50 000 API calls/month, 20 KMS keys, 25 vault secrets.

## Manifest operation access (unreleased source)

`qnsi::surface::operations()` returns the bundled catalog of 971 manifest
declarations across 15 services. `client.call_operation(operation_id,
&path_parameters, body, query, idempotency_key).await` uses the shared activation,
tenant binding and retry transport. Path parameters are encoded; missing and
dot-segment parameters fail before HTTP. Existing service methods are preserved.

Catalog presence is not typed payload-schema parity or live availability.
Backend schemas, permissions and endpoint-specific authentication still apply.
Publication, full-source coverage and production acceptance of these additions
are **NOT VERIFIED**.

## Install

Base install (HTTP clients for vault, KMS, audit - no native deps):

```bash
cargo add qnsi
```

With local PQC primitives (`qnsi::crypto` - FIPS 203/204/205 from the pure-Rust RustCrypto crates):

```bash
cargo add qnsi --features crypto
```

The `crypto` feature pulls in the RustCrypto [`ml-kem`](https://crates.io/crates/ml-kem),
[`ml-dsa`](https://crates.io/crates/ml-dsa) and [`slh-dsa`](https://crates.io/crates/slh-dsa)
crates. They are pure Rust, so no C toolchain, `cmake` or native liboqs is needed.
Only the three NIST-finalized standards are offered; names of pre-standard or
retired schemes (Kyber, Dilithium, Falcon, BIKE, FrodoKEM, sntrup761, Classic
McEliece, MAYO, HQC, CROSS) fail closed with `CryptoError::UnknownAlgorithm`.

Version 0.4.0 replaced the `oqs` 0.11 wrapper of 0.3.x (2026-12-11). The newest
`oqs-sys` release on crates.io still vendors liboqs 0.13.0 and refuses any other
system liboqs, and its name mapping sent `SLH-DSA-*` to the pre-standard SPHINCS+
variants. 0.4.0 was never published; 0.5.0 is on crates.io (published 2026-12-14).

`tests/native_crypto.rs` checks every parameter set against the FIPS 203/204/205
key, ciphertext and signature sizes, and checks that tampered ciphertexts,
messages, signatures and keys are rejected. These are local tests; cross-language
interoperability and distribution acceptance remain NOT VERIFIED.

The manifest declares Rust 1.99 as its minimum version. The current local checks
use the installed nightly toolchain; minimum-version and distribution-matrix
acceptance remain NOT VERIFIED. The async client uses `tokio`.

## Quick start

```rust
use qnsi::{Client, ClientOptions};
use qnsi::vault::CreateSecretRequest;
use qnsi::kms::CreateKeyRequest;
use qnsi::audit::LogEventRequest;
use base64::{engine::general_purpose::STANDARD, Engine};

#[tokio::main]
async fn main() -> Result<(), qnsi::Error> {
    let c = Client::new(ClientOptions::with_api_key(std::env::var("QNSI_API_KEY").unwrap()))?;

    // ── Vault - PQC-encrypted secret storage ─────────────────────────
    let secret = c.vault().create_secret(CreateSecretRequest {
        name: "openai-api-key".into(),
        payload_b64: STANDARD.encode(b"sk-..."),
        algorithm: Some("ml-kem-768".into()),
        metadata: None,
    }, None).await?;

    // ── KMS - server-side PQC keys ──────────────────────────────────
    let key = c.kms().create_key(CreateKeyRequest {
        key_id: None,                  // auto-generated UUID if omitted
        algorithm: "ml-dsa-65".into(),
        key_type: Some("data".into()), // root | master | data | byok
        metadata: None,
        exportable: Some(false),
        custody_enforcement: Some("service".into()),
    }, None).await?;
    let key_id = key["keyId"].as_str().unwrap();
    let signature = c.kms().sign(key_id, b"hello", None).await?;
    assert!(c.kms().verify(key_id, b"hello", &signature).await?);

    // ── Audit - immutable, hash-chained event log ───────────────────
    c.audit().log_event(LogEventRequest {
        event_type: "model.inference".into(),
        payload: serde_json::Map::from_iter([
            ("modelId".to_string(), serde_json::Value::String("gpt-4o".into())),
            ("latencyMs".to_string(), serde_json::Value::from(412)),
        ]),
        tags: None,
    }, None).await?;

    Ok(())
}
```

## Local PQC primitives

`qnsi::crypto` uses the same algorithm names as the TypeScript, Python and Go SDKs:

```rust
#[cfg(feature = "crypto")]
{
    use qnsi::crypto::{kem_round_trip, sig_round_trip};

    let (pk, sk, ct, ss) = kem_round_trip("ML-KEM-768")?;
    assert_eq!(ss.len(), 32);

    let (sig_pk, sig_sk, signature) = sig_round_trip("ML-DSA-65", b"hello")?;
}
```

For full lifecycle control (generate once, sign or decapsulate many times), use the byte-level functions: `kem_keypair`, `kem_encapsulate` and `kem_decapsulate` with a `KemAlgorithm`, and `sig_keypair`, `sign` and `verify` with a `SigAlgorithm` (resolve names with `kem_algorithm` and `sig_algorithm`). ML-KEM decapsulation keys are the 64-byte FIPS 203 seed and ML-DSA signing keys the 32-byte FIPS 204 seed.

## Verifying inbound webhooks

QNSI signs every webhook delivery with **ML-DSA-65** (FIPS 204, pure mode, empty
context). The signature covers the delivery id, the timestamp and the exact body
bytes:

```text
"qnsi-webhook-v1" LF X-QNSI-Webhook-Id LF X-QNSI-Webhook-Timestamp LF <raw body>
```

You verify with the published public key, so your receiver holds nothing secret.
The SDK embeds the production key `qnsi-webhook-2026-12` (SHA3-256 fingerprint
`13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5`) as the
default trusted key set. The verifier is always compiled and needs no Cargo
feature: ML-DSA-65 verification comes from the RustCrypto `ml-dsa` crate, a
required dependency since 0.5.0.

Pass the **raw request body**; it is parsed as JSON only after the signature
verifies:

```rust
use axum::{body::Bytes, http::{HeaderMap, StatusCode}};
use qnsi::{parse_webhook, WebhookHeaders, WebhookVerifyOptions};

async fn handle(headers: HeaderMap, body: Bytes) -> StatusCode {
    let qnsi_headers = WebhookHeaders::from_pairs(
        headers
            .iter()
            .filter_map(|(name, value)| Some((name.as_str(), value.to_str().ok()?))),
    );
    match parse_webhook(&body, &qnsi_headers, &WebhookVerifyOptions::default()) {
        Ok(event) => {
            // event.webhook_id is stable across retries: use it to de-duplicate.
            if event.event_type == "security.threat.detected.v1" {
                // ...
            }
            StatusCode::OK
        }
        Err(_) => StatusCode::BAD_REQUEST,
    }
}
```

`parse_webhook` fails closed with `qnsi::WebhookError` (its `reason` names the
check) when: the `X-QNSI-Webhook-Id`, `X-QNSI-Webhook-Timestamp`,
`X-QNSI-Signature` or `X-QNSI-Signature-Key-Id` header is missing; the key id is
not trusted; the signature header lacks the `ML-DSA-65=` prefix, is not base64
or is not 3309 bytes; the timestamp is not RFC 3339 or is more than 5 minutes
from now (`MAX_WEBHOOK_SKEW`, configurable through `max_skew`); the signature
does not verify; or the body is not a JSON object with string `event_type` and
`event_id`, or its `event_type` differs from the `X-QNSI-Event-Type` header.

The returned `WebhookEvent` carries `webhook_id`, `event_id`, `event_type`,
`occurred_at`, `tenant_id`, `api_version`, `payload` (empty if absent) and the
signing `key_id`.

To trust other keys (for example during a key rotation announced by QNSI), set
`WebhookVerifyOptions::keys` to a `WebhookKeys` map of key id to raw 1952-byte
public key. When you set it, **only** your map is trusted; it is not merged
with the default set. `default_webhook_keys()` returns the embedded set if you
want to extend it yourself.

`tests/webhooks.rs` verifies the shared QNSI SDK test vector
(`tests/webhook-test-vector.json`, a fixed-seed test key, not the production
key) with the RustCrypto `ml-dsa` crate, reproduces the vector's signature byte
for byte from the same seed, and covers every rejection path above. These are
local tests; a live delivery to a Rust receiver remains NOT VERIFIED.

Version 0.5.0 removed the previous HMAC-SHA-256 `sha256=` shared-secret
verifier (`verify_webhook_signature`). No QNSI delivery was ever signed that
way.

## Error handling

All errors flow through `qnsi::Error`:

| Variant                   | When                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------- |
| `qnsi::Error::Network(_)` | DNS, TLS, timeout, or connection failure                                                |
| `qnsi::Error::Auth(_)`    | API key rejected at activation                                                          |
| `qnsi::Error::Api(_)`     | A service returned 4xx/5xx with a structured body                                       |
| `qnsi::Error::Webhook(_)` | ML-DSA-65 signature mismatch, untrusted key id, expired timestamp, malformed body, etc. |

```rust
match c.vault().get_secret("missing").await {
    Err(qnsi::Error::Api(e)) if e.status_code == 404 => {
        println!("not found");
    }
    Err(e) => return Err(e),
    Ok(secret) => println!("got {secret:?}"),
}
```

## Activation + tier introspection

`qnsi::Client` performs a one-shot handshake against `/billing/v1/sdk/activate` on first use. The result is cached in memory; subsequent calls reuse it until ~1 minute before expiry. You can inspect the current activation:

```rust
let tenant_id = c.tenant_id().await?;
let tier      = c.tier().await?;
let limits    = c.limits().await?;
let sse_on    = c.has_feature("sseEnabled").await?;
```

If the activation token is rotated server-side, the SDK invalidates its cache and retries the originating request once on a 401.

## What's covered today

Convenience modules expose the following subsets of service contracts:

- `qnsi::vault` - secret creation, retrieval, version history, rotation, soft deletion, dynamic engine/configuration catalogs, credential issuance, lease listing/renewal/revocation and measured dynamic-secret statistics - wraps `services/vault-service`
- `qnsi::kms` - `create_key`, `list_keys`, `get_key`, `rotate_key`, `delete_key`, `sign`, `verify`, `wrap`, `unwrap_` - wraps `services/kms-service`
- `qnsi::audit` - `log_event`, `ingest_events` (batch), `list_events` - wraps `services/audit-service`
- `qnsi::auth` - `login`, `refresh_token`, `revoke`, `mfa_challenge`/`mfa_verify`, `evaluate_risk`, `list_risk_policies` - wraps `services/auth-service`
- `qnsi::tenant` - `create_tenant`, `get_tenant`, `update_tenant`, `list_tenants`, `get_crypto_policy`, `upsert_crypto_policy`, `get_current_health`, `get_current_quotas` - wraps `services/tenant-service`
- `qnsi::access` - `create_role`, `get_role`, `list_roles`, `delete_role`, `assign_role`, `revoke_role_assignment`, `check_permission` - wraps `services/access-control-service`
- `qnsi::billing` - `get_entitlements`, `ingest_meter`, `ingest_meters`, `list_invoices`, `get_invoice`, `get_credit_balance` - wraps `services/billing-service`
- `qnsi::crypto_inventory` - `list_assets`, `get_asset`, `get_asset_stats`, `discover_assets`, `get_readiness_score` - wraps `services/crypto-inventory-service` (CBOM)
- `qnsi::storage` - `put_object`, `get_object`, `delete_object`, `list_objects`, `list_buckets` - wraps `services/storage-service` (SSE-X)
- `qnsi::search` - `create_index`, `list_indexes`, `delete_index`, `upsert_vectors`, `query` - wraps `services/search-service` (vector search)
- `qnsi::ai` - `register_model`, model lifecycle, `submit_workload`, `invoke_inference`, `register_artifact` - wraps `services/ai-orchestrator`

Local primitives + integration:

- `qnsi::crypto` (feature-gated on `crypto`) - algorithm resolvers for ML-KEM, ML-DSA, historical SPHINCS+ names, Falcon, BIKE, FrodoKEM, Classic-McEliece and MAYO. Resolver names and historical aliases do not establish FIPS conformance or execution of every algorithm. (CROSS was removed outright on 2026-11-05.)
- `qnsi::parse_webhook` - ML-DSA-65 (FIPS 204) webhook signature verification against the embedded production key (or a caller key map) + typed `qnsi::WebhookEvent`
- `qnsi::Client::new` - API-key activation against `/billing/v1/sdk/activate` with caching and 401 retry

### Dynamic Vault and tenant contract (unreleased source)

Dynamic configuration creation requires `engine_type` and an approved
`connection_ref`. Optional TTL policy, role templates and credential metadata are
serialized with the backend's camelCase names. Credential responses retain
engine-specific fields. `list_leases` can request all recovery statuses;
`revoke_lease` retains the `revoking` queue acknowledgement rather than claiming
provider revocation has completed. Secret IDs, config IDs and lease IDs are encoded
as single URL path segments; empty/dot identifiers and version zero fail before
HTTP. Existing secret methods remain available, including soft deletion.

Crypto-inventory statistics/readiness methods now forward explicit nonempty
tenant arguments. The historical empty-string default selects the activated
tenant. Backend authorization is still required; no tenant delegation is approved
by this change.

On 2026-12-13 (0.5.0 source) the local all-features suite passed 50 tests
(49 under coverage instrumentation, which skips the one doctest), with none
ignored. Branch-enabled LLVM coverage includes all 18 production Rust source
files: 51.67% lines (1066/2063), 78.43% branches (80/102), 48.83% functions
(167/342) and 54.71% regions (1010/1846). The complete exact-100% gate FAILS.
`webhooks.rs`, `vault.rs` and `crypto.rs` each measure 100% lines, branches,
functions and LLVM regions; those subsets do not close the SDK-wide gate. Stale
instrumented objects left in `target/llvm-cov-target` by older builds are merged
into the report and distort it; delete that directory before measuring. LLVM
regions are not reported as a separate statement measurement. HTTP fixtures and
local native crypto tests are not production assurance. Publication,
distribution acceptance and live provider behavior remain NOT VERIFIED.

Reproduce the complete local gate from the monorepo root:

```bash
node scripts/verify/rust-sdk-tests.mjs
```

The `test:sdk-rust` package command invokes the same gate. It uses nightly branch
instrumentation, compares the report against every `src/**/*.rs` file, rejects
ignored/filtered tests and requires exact coverage counts, including branches.
Missing source, missing branch data, rounded percentages and malformed reports
fail closed. Four gate self-tests exercise those rejection paths. This does not
close the unmeasured statement metric or independent production acceptance.

## Remaining client work

- Async streaming for `Storage::get_object` on large objects
- Pre-built `qnsi::test_support` helper that mocks the QNSI API for tests
- Generated typed responses (currently `serde_json::Value`) for every method

## License

Apache-2.0. See [LICENSE](../../../LICENSE).
