# QNSI JVM SDK - `com.heossi:qnsi`

Official **JVM / Android** SDK for the Quantum-Native Security Infrastructure (QNSI).
One artifact serves both server-side JVM (Spring Boot, plain Java/Kotlin) and
native Android (API 21+), because its runtime dependencies - **OkHttp** (transport),
kotlinx.serialization, and, from 0.5.0, Bouncy Castle `bcprov-jdk18on` (the
ML-DSA-65 webhook verifier) - run on both. Mirrors the wire contract of the `@heossihq/qnsi` (npm), `qnsi`
(PyPI), and Go/Rust SDKs.

> **`com.heossi:qnsi:0.3.0`.** The ten service sub-clients route via `/proxy/<svc>/v1`
> and the auth client targets the auth routes. Source-local tests do not establish
> production acceptance. Service sub-clients: vault, kms, audit, tenant, access,
> billing, cryptoInventory, storage, search, ai. The `auth` client covers password login,
> session refresh/revoke, MFA, and risk-based auth; WebAuthn passkeys and SAML/OIDC
> federation are intentionally not exposed (no per-call backend surface).
> (Supersedes the retired `io.cuilabs:qnsp` line published under the former brand.)

## Manifest operation access (unreleased source)

`SurfaceClient.operations()` returns the bundled catalog of 947 manifest
declarations across 15 services. `qnsi.surface.callOperation(operationId,
pathParameters, body, options)` uses shared activation, tenant binding and retry.
It returns `JsonElement`, preserving object, array and scalar JSON responses;
malformed JSON fails instead of becoming an empty object. Options carry query
and idempotency data. Invalid path parameters fail before HTTP.

Existing service methods are preserved. Catalog presence is not live
availability, payload-schema parity or an authentication grant. Publication,
Android on-device acceptance and production acceptance of these additions are
**NOT VERIFIED**; their local wire contract is covered by the exact-100% gate
below.

## Install

Gradle (Kotlin DSL):
```kotlin
dependencies {
    implementation("com.heossi:qnsi:0.4.0")
}
```

Maven:
```xml
<dependency>
  <groupId>com.heossi</groupId>
  <artifactId>qnsi</artifactId>
  <version>0.4.0</version>
</dependency>
```

Get a free API key at <https://cloud.qnsi.heossi.com/auth>.

## Design

| Concern         | Choice                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------- |
| Source language | Kotlin, with a Java-interop-clean public API (`@JvmStatic` / `@JvmOverloads`)             |
| Transport       | OkHttp 5.5 (JVM **and** Android 21+)                                                      |
| JSON            | kotlinx.serialization (compile-time, no reflection → R8/ProGuard-clean)                   |
| Errors          | unchecked `QnsiException` hierarchy (no checked-exception noise for Java)                 |
| Crypto          | **not in this SDK** - server-side KMS does PQC; on-device stays Bouncy Castle / OS-native |

## Usage

```kotlin
val qnsi = QnsiClient(System.getenv("QNSI_API_KEY"))
qnsi.ensureActivated()                       // surfaces an invalid key eagerly
println("tenant=${qnsi.tenantId()} tier=${qnsi.tier()}")

// Server-side PQC keys
val key = qnsi.kms.createKey(CreateKeyRequest(algorithm = "ml-dsa-65", purpose = "signing"))
val sig = qnsi.kms.sign(key["keyId"]!!.jsonPrimitive.content, "hello".toByteArray())

// PQC-encrypted vault
qnsi.vault.createSecret(CreateSecretRequest(name = "api-key", payloadB64 = base64Payload))

// Audit, tenant, billing, access, storage, search, ai … all on `qnsi.<service>`
```

```java
QnsiClient qnsi = new QnsiClient(System.getenv("QNSI_API_KEY"));
qnsi.ensureActivated();
JsonObject key = qnsi.kms().createKey(new CreateKeyRequest("ml-dsa-65", "signing"));
```

Service methods return `kotlinx.serialization.json.JsonObject` (mirroring the
reference `@heossihq/qnsi` SDK's untyped responses); KMS `sign`/`wrap`/`unwrap`
return `ByteArray`, `verify` returns `Boolean`. Mutating calls accept an
optional `idempotencyKey`; list calls accept a `query` map.

## Webhook verification (0.5.0, unreleased source)

QNSI signs every webhook delivery with **ML-DSA-65** (FIPS 204, pure mode, empty
context) using the platform webhook signing key. A receiver verifies with the
published **public** key, so it holds no secret. The SDK embeds exactly one trusted
key by default: `qnsi-webhook-2026-12` (SHA3-256 fingerprint
`13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5`).

Delivery headers (names are case-insensitive): `X-QNSI-Webhook-Id` (delivery id,
stable across retries; use it to de-duplicate), `X-QNSI-Webhook-Timestamp`,
`X-QNSI-Event-Type`, `X-QNSI-Signature-Key-Id`, and
`X-QNSI-Signature: ML-DSA-65=<base64 signature>`. The signed message is
`"qnsi-webhook-v1" LF id LF timestamp LF <raw body bytes>`.

```kotlin
// rawBody: the exact request bytes. headers: the request headers.
val event = QnsiWebhooks.parse(rawBody, headers)
println("${event.webhookId} ${event.eventType} tenant=${event.tenantId}")
```

```java
QnsiWebhookEvent event = QnsiWebhooks.parse(rawBody, id, timestamp, signature, keyId, eventType);
```

`parse` fails closed with `QnsiWebhookException` on a missing header, an untrusted
key id, a malformed or non-verifying signature, a timestamp more than 5 minutes
(`maxSkewMs`) from now, or a body that is not a QNSI event; the JSON body is parsed
only after the signature verifies. Pass `trustedKeys` (key id to raw 1952-byte
public key) to replace the default key set; it is not merged with it. Verification
uses Bouncy Castle's lightweight `MLDSASigner` directly (no JCA provider
registration, no global state), because the JDK's own ML-DSA needs Java 24+.
The shared-secret HMAC `sha256=` verifier of 0.4.0 and earlier is removed: no QNSI
delivery was ever signed that way.

## Activation gate

The SDK calls `POST /billing/v1/sdk/activate` with
`{ sdkId: "qnsi-jvm", runtime: "jvm", sdkVersion }`. These values exist in the
repository activation enums. Live enrollment and authentication still require
independent acceptance against the deployed billing-service; source enum
membership alone does not establish that a published client can authenticate:
- `packages/sdk-activation/src/types.ts`
- `packages/qnsi/src/_activation/types.ts`
- `apps/billing-service/src/routes/sdk-activation-schemas.ts`

Verify the live activation contract with authorized credentials before release.
Do not infer tenant approval from a catalog or caller-supplied metadata.

## Build & test

```bash
pnpm test:sdk-jvm                      # from the repo root: the exact-100% local gate
cd sdks/jvm && ./gradlew check         # the same Gradle gates plus `test` (Gradle wrapper 9.9.1)
```

(Requires network on first run to resolve OkHttp / kotlinx.serialization / JUnit.)
`pnpm test:sdk-jvm` (`scripts/verify/jvm-sdk-tests.mjs`) runs, without the build
cache: `coverageTest` (every test class except `ProdSmokeTest`), `koverVerify`
(JaCoCo engine; missed LINE, BRANCH and INSTRUCTION count must be 0 across every
class compiled from `src/main/kotlin`, no exclusions), `apiCheck`,
`animalsnifferMain` and the same coverage gate for `crypto/`, then re-reads the
JUnit and coverage XML (no failed or skipped test, METHOD and CLASS counters also
complete, every compiled class in the denominator).

Android: the SDK's own bytecode is checked against the Android API 21 signature
(`com.toasttab.android:gummy-bears-api-21`) by `animalsnifferMain`, which is part
of `check`. The webhook verifier parses timestamps with the Kotlin standard
library's `kotlin.time.Instant`, not `java.time` (Android API 26+). Running on an
Android device or emulator, and the dependencies' own API levels, are
**NOT VERIFIED** by this build.

`ProdSmokeTest` is the production verifier. It needs `QNSP_CANARY_KEY` (and
`QNSP_CANARY_EMAIL` / `QNSP_CANARY_PASSWORD` / `QNSP_CANARY_TENANT` for login; the
key/secret mutation case also needs `QNSP_CANARY_MUTATION_SCOPE`) and fails closed
without them, so `./gradlew test` and `check` fail without approved canary
credentials. Local HTTP contracts do not establish live provider or customer
acceptance.

Vault exposes engine catalog, config creation/listing, credential issuance,
lease listing/renewal/revocation and dynamic statistics. Revocation acknowledgement
is a queued `revoking` state, not evidence that the provider credential was revoked.
Existing secret methods remain available. Crypto-inventory statistics/readiness
preserve explicit tenant arguments; the new source selector forwards the actual
backend discovery selector. Legacy discovery targets/modes/options are retained
but are not consumed by the backend discovery handler.

## License

Apache-2.0.

## On-device PQC module - `com.heossi:qnsi-crypto` (JVM / Android)

The optional `crypto/` subproject adds on-device post-quantum cryptography for
JVM and Android callers: ML-KEM-768 / ML-KEM-1024 (FIPS 203) and ML-DSA-65 /
ML-DSA-87 (FIPS 204) via Bouncy Castle's lightweight API (`QnsiDevicePqc`).
It runs identically on any JVM and on Android API 21+ (no dependence on the
Android 17 Keystore floor) and uses raw NIST wire encodings, proven
byte-for-byte interoperable with Apple CryptoKit and `@noble/post-quantum` by
`scripts/verify/mobile-pqc-interop.mjs` (8/8 checks). It is a separate artifact
so the core SDK carries only the ML-DSA-65 webhook verifier from Bouncy Castle, not
the device key-generation API; a failed
PQC operation throws (fail closed) and every result carries the
`"bouncycastle"` provider label.

```kotlin
val pair = QnsiDevicePqc.generateSigningKeyPair(QnsiDevicePqc.SignatureAlgorithm.ML_DSA_65)
val sig = QnsiDevicePqc.sign(QnsiDevicePqc.SignatureAlgorithm.ML_DSA_65, pair.privateKey, msg)
```
