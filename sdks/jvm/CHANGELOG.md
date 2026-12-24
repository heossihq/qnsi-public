# Changelog - `com.heossi:qnsi` (JVM SDK)

## Unreleased

### Removed

- The bundled operation catalog (`surface-operations.json`) drops the 14 legacy KMS archive and escrow write operations, from 947 to 933 entries: `POST /kms/v1/keys/:keyId/archive`, `POST /kms/v1/archived-keys/:archivedKeyId/access`, `DELETE /kms/v1/archived-keys/expired`, `POST /kms/v1/recovery-requests` and its `/:requestId/approve`, `/reject` and `/execute`, `POST /kms/v1/escrow/keys`, `POST /kms/v1/escrow/policies`, `PATCH /kms/v1/escrow/policies/:policyId`, and `POST /kms/v1/escrow/recovery/initiate`, `/submit-share`, `/approve` and `/execute`. kms-service answered all of them with `410 NOT_RECOVERABLE` from 2026-07-26 and deleted them on 2026-12-15 (they now answer 404). Use the `/kms/v2/custody` operations instead; the legacy `GET` operations remain.

## 0.5.0 - 2026-12-14

Published to Maven Central on 2026-12-14, signed by key
`182CDEB39D55E271B305187EBD823F45EE73F8E1` (identity
`HEOSSI (PTE.) LTD (QNSI release signing) <qnsi-security@heossi.com>`).

### Breaking: ML-DSA-65 webhook verification replaces HMAC

- `QnsiWebhooks.parse` now verifies the ML-DSA-65 (FIPS 204, pure mode, empty
  context) signature QNSI puts on every webhook delivery, against a trusted
  PUBLIC key set. Signed message: `"qnsi-webhook-v1" LF <X-QNSI-Webhook-Id> LF
  <X-QNSI-Webhook-Timestamp> LF <raw body>`; header
  `X-QNSI-Signature: ML-DSA-65=<base64>`, key id in `X-QNSI-Signature-Key-Id`.
- Two overloads: `parse(body, headers, trustedKeys?, maxSkewMs, nowMs)` (header
  names matched case-insensitively) and `parse(body, webhookId, timestamp,
  signatureHeader, keyId, eventTypeHeader?, trustedKeys?, maxSkewMs, nowMs)`.
  Checks run in order and fail closed with `QnsiWebhookException`: required
  headers, trusted key id, `ML-DSA-65=` prefix and 3309-byte signature, 5-minute
  replay window, signature, then JSON (`event_type`/`event_id` strings;
  `event_type` must equal `X-QNSI-Event-Type` when present).
- Default trusted key set is exactly `qnsi-webhook-2026-12` (SHA3-256
  `13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5`), exposed
  via `defaultTrustedKeys()`. A caller-supplied `trustedKeys` map replaces it
  (no merge).
- `QnsiWebhookEvent` gains `webhookId`, `tenantId`, `apiVersion` and `keyId`
  (constructor, `copy` and `componentN` signatures change).
- Removed: the HMAC-SHA-256 `sha256=` shared-secret verifier
  (`verifySignature(...)` and the secret-based `parse(...)` overloads). No QNSI
  delivery was ever signed that way.
- New constants: `SIGNATURE_ALGORITHM`, `PRODUCTION_KEY_ID`, and the
  `HEADER_*` names.

### QNSI rename

- Activation handshake reports `sdkId = "qnsi-jvm"` (was `qnsp-jvm`) and
  `sdkVersion = "0.5.0"` (the constant had been left at `0.2.0`).
- Session-authenticated auth calls send `x-qnsi-tenant-id` (was
  `x-qnsp-tenant-id`).

### Webhook timestamps without `java.time`

- `X-QNSI-Webhook-Timestamp` is parsed with the Kotlin standard library's
  `kotlin.time.Instant` instead of `java.time` (Android API 26+). It accepts RFC
  3339 date-times with seconds and `Z` or a numeric offset (QNSI sends
  `2026-12-13T09:30:00.000Z`). Forms `java.time` also accepted but RFC 3339 does
  not, such as a missing seconds field (`2026-12-14T10:00Z`), now fail with
  `timestamp is not RFC 3339`.
- The transport sets OkHttp's call timeout with `TimeUnit` instead of
  `java.time.Duration`; behaviour is unchanged.

### Build gates

- Exact-100% coverage gate (Kover, JaCoCo engine): `coverageTest` + `koverVerify`,
  wrapped by `pnpm test:sdk-jvm`. Android API 21 bytecode gate
  (`animalsnifferMain`, part of `check`).

### Dependencies

- New runtime dependency `org.bouncycastle:bcprov-jdk18on:1.87`
  (`implementation` scope; lightweight `MLDSASigner` API only, no JCA provider
  registration). The JDK's built-in ML-DSA needs Java 24+, which this Java 8 /
  Android API 21+ artifact cannot require.


## 0.1.0 - published to Maven Central 2026-06-01

First public release: `io.heossi:qnsi:0.1.0` is live on Maven Central
(`implementation("io.heossi:qnsi:0.1.0")`), GPG-signed, verified consumable
from a clean Gradle resolve. Contents below.

### Phase 1: core

- `QnsiClient` entry point (apiKey / baseUrl / timeoutMs; `@JvmOverloads`).
- `internal.Internal` OkHttp transport: Bearer auth, lazy activation cache,
  401 → re-activate → retry once, single per-call timeout, query/idempotency.
- `internal.Activation` handshake against `POST /billing/v1/sdk/activate`
  (`sdkId=qnsp-jvm`, `runtime=jvm`). Cache TTL honours the server's
  `expiresInSeconds` (corrects the npm SDK's latent `expiresAt` fallback).
- `QnsiException` taxonomy: `QnsiNetworkException`, `QnsiAuthException`,
  `QnsiApiException`, `QnsiWebhookException`.
- `QnsiWebhooks` - constant-time HMAC-SHA-256 verification + typed event parse,
  using `javax.crypto` only (no extra dependency).
- Tests: webhook verify/parse (pure JVM) + transport/activation/401-retry
  (OkHttp MockWebServer).

### Phase 2: service sub-clients

- All 11 service clients on the verified transport, mirroring the `@heossihq/qnsp`
  wire contract (paths, verbs, camelCase fields): `kms` (create/list/get/rotate/
  delete/sign/verify/wrap/unwrap), `vault`, `audit`, `auth` (login/refresh/revoke/
  passkeys/MFA/federation/risk), `tenant`, `access`, `billing`, `cryptoInventory`,
  `storage` (get/put with base64 via okio), `search`, `ai`.
- Typed `@Serializable` request DTOs (Java-constructable via `@JvmOverloads`);
  responses return `JsonObject` (matches the reference SDK's untyped responses);
  KMS crypto ops return `ByteArray`/`Boolean`.
- Verified: gradle build green, 16 tests 0 failures (InternalTest 4,
  ServiceClientsTest 7, WebhooksTest 5).

Pending: Phase 0 billing-service enum + deploy; Phase 3 explicit-API +
binary-compatibility validator; Phase 4 Maven Central.
