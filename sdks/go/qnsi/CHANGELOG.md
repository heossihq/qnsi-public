# Changelog

All notable changes to the QNSI Go SDK (`github.com/heossihq/qnsi-public/sdks/go/qnsi`) will be documented here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Removed

- The bundled operation catalog (`surface-operations.json`) drops the 14 legacy KMS archive and escrow write operations, from 947 to 933 entries: `POST /kms/v1/keys/:keyId/archive`, `POST /kms/v1/archived-keys/:archivedKeyId/access`, `DELETE /kms/v1/archived-keys/expired`, `POST /kms/v1/recovery-requests` and its `/:requestId/approve`, `/reject` and `/execute`, `POST /kms/v1/escrow/keys`, `POST /kms/v1/escrow/policies`, `PATCH /kms/v1/escrow/policies/:policyId`, and `POST /kms/v1/escrow/recovery/initiate`, `/submit-share`, `/approve` and `/execute`. kms-service answered all of them with `410 NOT_RECOVERABLE` from 2026-07-26 and deleted them on 2026-12-15 (they now answer 404). Use the `/kms/v2/custody` operations instead; the legacy `GET` operations remain.

## [0.5.0] - 2026-12-14

Tagged `sdks/go/qnsi/v0.5.0` on heossihq/qnsi-public (3f52a29) and served by proxy.golang.org.

### Breaking

- **Webhook verification is now ML-DSA-65.** QNSI signs every webhook delivery with ML-DSA-65 (FIPS 204, pure mode, empty context) over `"qnsi-webhook-v1\n" + webhookId + "\n" + timestamp + "\n" + rawBody`, carried in `X-QNSI-Signature: ML-DSA-65=<base64>` with `X-QNSI-Webhook-Id`, `X-QNSI-Webhook-Timestamp`, `X-QNSI-Event-Type` and `X-QNSI-Signature-Key-Id`. The new `VerifyWebhook(body, header, *WebhookVerifyOptions) (*WebhookEvent, error)` verifies with the Go standard library `crypto/mldsa` package, so webhook receivers need no cgo or native library. It fails closed in a fixed order (headers, trusted key id, signature encoding and 3309-byte length, timestamp skew, signature, then body shape) and returns `*WebhookError` for every failure.
- **Removed** the HMAC-SHA-256 `sha256=` shared-secret verifier: `VerifyWebhookSignature` and `ParseWebhook` are gone. No QNSI delivery used that scheme.
- `WebhookEvent` fields are now `WebhookID`, `EventID`, `EventType`, `OccurredAt`, `TenantID`, `APIVersion`, `Payload` (always non-nil) and `KeyID`; the `Raw` field was removed.
- **Package renamed** from `qnsp` to `qnsi` to match the module directory. The import path is unchanged (`github.com/heossihq/qnsi-public/sdks/go/qnsi`); code that referred to the package as `qnsp.X` must use `qnsi.X` (or import with an explicit `qnsp` alias). Error strings now start with `qnsi:` and `qnsi/crypto:`.

### Added

- `DefaultWebhookKeys()` returns the embedded production webhook key `qnsi-webhook-2026-12` (1952-byte ML-DSA-65 public key, SHA3-256 `13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5`). `WebhookVerifyOptions.TrustedKeys` replaces (never merges with) that set.
- Constants `WebhookSignatureAlgorithm`, `WebhookSignatureVersion`, `DefaultWebhookKeyID`, and the `Header*` webhook header names. `MaxWebhookSkew` (5 minutes) is kept.

### Changed

- The SDK sends the tenant header as `x-qnsi-tenant-id` (was `x-qnsp-tenant-id`).
- The internal activation SDK id default is `qnsi-go` (was `qnsp-go`); the public package already reported `qnsi-go`.
- SDK version reported in activation and the user agent is `0.5.0`.

## [0.4.0] - 2026-07-06

### Changed

- **Module path** is now `github.com/heossihq/qnsi-public/sdks/go/qnsi` (GitHub org renamed `heossi-hq` → `heossihq`). Consumers on the old import path must update; old imports fail Go's module-path check.
- First tagged release on the refreshed public mirror. Verified: clean-room `go get …@v0.4.0` + real prod activation against `api.qnsi.heossi.com` (canary tenant, `tier=free`).

## [0.3.0] - 2026-06-14

**Routing + wire-contract fix - the service clients now actually reach production.** A
reaudit (2026-06-13/14) found every service client targeted bare `/<svc>/v1` paths, which the
edge gateway answers with `404 "No route found"` (service traffic must go through the `/proxy/*`
handler), plus a set of request/response field-name and tenant-scoping mismatches. All proven
end-to-end against production through the real SDK (`prodsmoke_test.go`, `auth/prodsmoke_test.go`,
gated on the synthetic-canary key).

### Fixed

- **All service prefixes** `/<svc>/v1` → `/proxy/<svc>/v1` (and storage's double `/storage/storage/v1`
  → `/proxy/storage/v1`). Bare paths 404'd at the edge.
- **Central tenantId injection** - the activated tenant is now injected into every GET query and
  write body (caller-supplied wins). Backend read/write routes scope by `tenantId`; without it
  `kms`/`vault` list+create returned `400 "missing tenant"`.
- **`kms`** request/response fields: `Sign`/`Verify` use `data`/`signature` (were
  `dataB64`/`signatureB64`); `Wrap`/`Unwrap` use `dataKey`/`wrappedKey`; `CreateKey` now sends the
  required `keyId` (generated) + `keyType` (`data`) and folds `purpose` into `metadata` (was
  `{algorithm, purpose}` → `400 "Invalid request body"`).
- **`vault`** `CreateSecret` maps `PayloadB64` → `payload`; `RotateSecret` → `newPayload` (were
  `payloadB64`, silently stripped by the non-strict schema → empty stored secret).
- **`qnsp/auth`** rewritten to the real routes: `Login` → `/edge/auth/login`, `RefreshToken` →
  `/edge/auth/token/refresh` (credentials/refresh in body, no auth header); `Revoke`/`MfaChallenge`/
  `MfaVerify`/`EvaluateRisk`/`ListRiskPolicies` → bare `/auth/*` with the cached session JWT +
  `x-qnsp-tenant-id` header. `Login` caches the session for subsequent calls.

### Removed

- **WebAuthn passkey and SAML/OIDC federation methods** from `qnsp/auth`. The old `/passkeys/*`
  and `/federate/*` paths did not exist on the backend; the real surfaces are `/auth/webauthn/*`
  (a browser authenticator ceremony, not driveable from a server-side api-key SDK) and
  `/auth/federation/scim|saml/acs` (a SCIM/SAML-ACS provisioning + callback API). Removed rather
  than ship dead endpoints.

## [0.2.0] - 2026-04-30

**Full-parity release.** Adds the two customer-facing service modules that were missing in 0.1.0, bringing the Go SDK to feature parity with the TypeScript family (11 service modules total).

### Added

- `qnsp/auth` - `*Client` with `Login`, `RefreshToken`, `Revoke`, WebAuthn passkey lifecycle (register/authenticate start+complete, list, delete), `MfaChallenge`/`MfaVerify`, `FederateSAML`/`FederateOIDC`, `EvaluateRisk`, `ListRiskPolicies`. Wraps `services/auth-service` (`/auth/v1`).
- `qnsp/ai` - `*Client` with model registry (`RegisterModel`, `ListModels`, `GetModel`, `UpdateModel`, `ActivateModel`, `DeployModel`), workloads (`SubmitWorkload`, `GetWorkload`, `ListWorkloads`, `CancelWorkload`) with enclave-attestation metadata, `InvokeInference`, `RegisterArtifact`. Wraps `services/ai-orchestrator` (`/ai/v1`).
- Top-level `Client.Auth()` and `Client.AI()` accessors.

### Changed

- Activation handshake reports `sdkVersion="0.2.0"` (was `0.1.0`).

## [0.1.0] - 2026-04-30

Initial release. The SDK is general-purpose - every QNSP customer uses the same shape, with no per-partner namespaces.

### Added

- `qnsp.Client` with `Vault()`, `KMS()`, `Audit()`, `Tenant()`, `Access()`, `Billing()`, `CryptoInventory()`, `Storage()`, `Search()` accessors over a shared activation cache and HTTP connection pool.
- `qnsp/vault` - `*Client` with `CreateSecret`, `GetSecret`, `GetSecretVersion`, `RotateSecret`, `DeleteSecret`, `ListSecretVersions`.
- `qnsp/kms` - `*Client` with `CreateKey`, `ListKeys`, `GetKey`, `RotateKey`, `DeleteKey`, `Sign`, `Verify`, `Wrap`, `Unwrap`.
- `qnsp/audit` - `*Client` with `LogEvent`, `IngestEvents` (batch), `ListEvents`.
- `qnsp/tenant` - tenant CRUD, crypto-policy management, quotas, health snapshots.
- `qnsp/access` - RBAC roles, role assignments, `CheckPermission`.
- `qnsp/billing` - `GetEntitlements`, usage-meter ingest, invoice listing, credit-balance lookup.
- `qnsp/cryptoinventory` - Cryptographic Bill of Materials: asset listing, discovery runs, PQC readiness score.
- `qnsp/storage` - PQC-encrypted object storage (SSE-X): `PutObject`, `GetObject`, `DeleteObject`, `ListObjects`, `ListBuckets`.
- `qnsp/search` - encrypted vector search: index lifecycle, `UpsertVectors`, `Query`.
- Each submodule also exposes a generic `Do(ctx, method, path, body, query, idempotencyKey)` escape hatch for endpoints not yet typed.
- `qnsp/crypto` - local PQC primitives wrapping `liboqs-go` 0.12.0. Covers ML-KEM (FIPS 203), ML-DSA (FIPS 204), SLH-DSA (FIPS 205), Falcon, plus the full liboqs 0.12.0 algorithm surface (HQC, BIKE, FrodoKEM, Classic-McEliece, MAYO, CROSS). Algorithm names mirror `@heossihq/qnsp-cryptography` (TypeScript), `qnsp.crypto` (Python), and the new Rust SDK.
- `qnsp.Activator` - one-shot handshake against `/billing/v1/sdk/activate` with `sdkId="qnsp-go"`, cached with a 60 s near-expiry buffer.
- `qnsp.ParseWebhook` and `qnsp.VerifyWebhookSignature` - HMAC-SHA-256 verify, replay protection (`qnsp.MaxWebhookSkew = 5 * time.Minute`), typed `qnsp.WebhookEvent`.
- Top-level introspection: `Client.TenantID`, `Client.Tier`, `Client.Limits`, `Client.HasFeature`.
- Typed errors: `qnsp.Error`, `qnsp.NetworkError`, `qnsp.AuthError`, `qnsp.APIError`, `qnsp.WebhookError`.

### Notes

- The crypto subpackage requires `liboqs` to be installed at link time (`brew install liboqs` on macOS, `apt install liboqs-dev` on Debian). If you do not import `qnsp/crypto`, no native library is required.
