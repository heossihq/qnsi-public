# Changelog - qnsi-swift

All notable changes to the QNSI Swift SDK. Versions follow semver; SwiftPM
consumers install them from the `heossihq/qnsi-public` mirror by semver tag.

## Unreleased

### Removed

- The bundled operation catalog (`surface-operations.json`) drops the 14 legacy KMS archive and escrow write operations, from 947 to 933 entries: `POST /kms/v1/keys/:keyId/archive`, `POST /kms/v1/archived-keys/:archivedKeyId/access`, `DELETE /kms/v1/archived-keys/expired`, `POST /kms/v1/recovery-requests` and its `/:requestId/approve`, `/reject` and `/execute`, `POST /kms/v1/escrow/keys`, `POST /kms/v1/escrow/policies`, `PATCH /kms/v1/escrow/policies/:policyId`, and `POST /kms/v1/escrow/recovery/initiate`, `/submit-share`, `/approve` and `/execute`. kms-service answered all of them with `410 NOT_RECOVERABLE` from 2026-07-26 and deleted them on 2026-12-15 (they now answer 404). Use the `/kms/v2/custody` operations instead; the legacy `GET` operations remain.

## 0.2.0 - 2026-12-14

Tagged `0.2.0` on heossihq/qnsi-public (3f52a29).

### Breaking

- Webhook verification is now ML-DSA-65 (FIPS 204), matching what QNSI actually
  delivers. `QnsiWebhooks.verify(body:headers:trustedKeys:maxSkew:now:)` and
  `QnsiWebhooks.verify(body:webhookId:timestamp:signatureHeader:keyId:eventTypeHeader:trustedKeys:maxSkew:now:)`
  verify the `X-QNSI-Signature: ML-DSA-65=<base64>` signature over
  `"qnsi-webhook-v1" LF id LF timestamp LF body` against a trusted public key,
  enforce the replay window, and return a typed `QnsiWebhookEvent`.
- Removed the HMAC-SHA-256 shared-secret verifier
  (`QnsiWebhooks.verifySignature(body:signatureHeader:secret:)` and
  `QnsiWebhooks.parse(body:signatureHeader:secret:...)`). No QNSI delivery ever
  used it.
- `QnsiWebhookEvent` now carries `webhookId`, `tenantId`, `apiVersion` and
  `keyId`; `occurredAt` is optional (nil when the body has no `occurred_at`).
- The default trusted key set is exactly the production key
  `qnsi-webhook-2026-12`. A caller-supplied `trustedKeys` map replaces it.
- ML-DSA-65 verification uses Apple CryptoKit and requires iOS 26 / macOS 26.
  Below that floor verification throws `QnsiError.webhook` (fail closed).
- `QnsiError.description` now starts with `qnsi:` instead of `qnsp:`.

### Changed

- Query keys and values are percent-encoded byte by byte over UTF-8 outside the
  RFC 3986 unreserved set, the same encoder used for path segments. Non-ASCII
  letters and digits were previously sent unencoded.
- CryptoKit PQC (device PQC and webhook verification) now also requires the OS
  version reported by `ProcessInfo` to be 26.0 or later, in addition to the
  compiler `#available` check; either failing throws (fail closed).
- The SwiftPM manifest at the repository root (served by `heossihq/qnsi-public`)
  declares the SDK resource bundle, so `Bundle.module` builds from the mirror.
- Session-authenticated requests send the tenant as `x-qnsi-tenant-id`
  (previously `x-qnsp-tenant-id`). The edge gateway maps it to the internal
  header.
- User-Agent and activation `sdkVersion` report `0.2.0`.

## 0.1.0

- First release: `QnsiClient` with eleven service sub-clients, the activation
  handshake, and on-device ML-KEM / ML-DSA via CryptoKit (`QnsiDevicePqc`).
