# Publishing `com.heossi:qnsi` to Maven Central

> **Status (2026-12-14):** `com.heossi:qnsi` 0.3.0, 0.4.0 and 0.5.0 and `com.heossi:qnsi-crypto`
> 0.1.0 are on Maven Central. Publish with
> `scripts/automation/publish-jvm-central.sh --publish <qnsi|qnsi-crypto>`: for `qnsi` it runs
> the exact-100% gate (`pnpm test:sdk-jvm`) and `ProdSmokeTest` against production (canary
> credentials from Secrets Manager `qnsp/prod/synthetic-canary-key`), refuses a version Central
> already serves, refuses any signature not from the release key, uploads, releases and waits
> for PUBLISHED. Prove the published jar with
> `QNSI_WEBHOOK_SDKS=jvm AWS_PROFILE=qnsp-admin node scripts/verify/webhooks-prod.mjs`.
>
> **Legacy:** `io.cuilabs:qnsp` (`0.1.0`, `0.2.0`) stays on Central under the former brand.
> **Maven Central is immutable** - published artifacts can NOT be deleted (by anyone,
> including Sonatype); they can only be superseded.

## How 0.1.0 was published (the working method)

The repo's `build.gradle.kts` (`maven-publish` + `signing`) produces correctly
**signed** artifacts via `publishToMavenLocal`. The Central Portal upload was
done **manually** (the vanniktech plugin requires Kotlin ≥ 2.2; this SDK is on
2.0.21), via a signed bundle:
1. `set -a; . ./.env; set +a` then export the armored key:
   `export SIGNING_KEY="$(gpg --armor --pinentry-mode loopback --passphrase "$SIGNING_PASSWORD" --export-secret-keys "$SIGNING_KEY_ID")"`
2. `cd sdks/jvm && ./gradlew publishToMavenLocal` → signed artifacts + `.asc` in `~/.m2`.
3. Build a zip in `com/heossi/qnsi/0.3.0/` layout with each artifact + `.asc` + md5/sha1/sha256/sha512.
4. `POST https://central.sonatype.com/api/v1/publisher/upload?publishingType=USER_MANAGED`
   with `Authorization: Bearer base64($CENTRAL_USERNAME:$CENTRAL_PASSWORD)`, form `bundle=@zip`.
5. Poll `POST /api/v1/publisher/status?id=<id>` → `VALIDATED`.
6. Release: `POST /api/v1/publisher/deployment/<id>` → `PUBLISHING` → `PUBLISHED`.

Signing key: GPG fpr `182CDEB39D55E271B305187EBD823F45EE73F8E1` (keyid `BD823F45EE73F8E1`),
identity `HEOSSI (PTE.) LTD (QNSI release signing) <qnsi-security@heossi.com>` since 2026-12-14
(the former-brand identity is revoked, the key is unchanged), on keyserver.ubuntu.com and
keys.openpgp.org (which shows the identity only after the address confirms its verification mail). Creds (`CENTRAL_USERNAME/PASSWORD`,
`SIGNING_PASSWORD`, `SIGNING_KEY_ID`) live in the gitignored `.env`.

## Original prerequisites (now satisfied)

## Prerequisites (one-time, require a human)

1. **Register the `com.heossi` namespace on the Central Portal**
   (<https://central.sonatype.com>). Verify ownership via the DNS TXT challenge
   on `heossi.com`. Until verified, no `com.heossi:*` artifact can be published.
2. **Generate a GPG signing key**, publish the public key to a keyserver, and
   provide it to the release environment as `SIGNING_KEY` (ASCII-armored private
   key) + `SIGNING_PASSWORD`. The `signing` block in `build.gradle.kts` engages
   only when `SIGNING_KEY` is present.
3. **Central Portal publisher token** → expose as Gradle properties / env for
   the upload step.

## Release steps (once the above exist)

```bash
pnpm test:sdk-jvm                             # repo root: exact-100% coverage, apiCheck, Android API 21 gate
cd sdks/jvm
QNSP_CANARY_KEY=... ./gradlew :test --tests 'com.heossi.qnsi.ProdSmokeTest'   # production verifier
./gradlew publishToMavenLocal                 # final smoke of the publication
# Publish: bundle the staged artifacts and upload via the Central Portal
# (publisher API or the central-publishing Gradle plugin), then release the
# deployment in the Portal UI / API.
```

## Hard ordering - do NOT publish before Phase 0

The SDK calls `POST /billing/v1/sdk/activate` with `sdkId=qnsi-jvm`,
`runtime=jvm`. Those values must already be in the **billing-service** enum and
**deployed to production** before any user can activate. Verify live:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'authorization: Bearer test_invalid_key' -H 'content-type: application/json' \
  -d '{"sdkId":"qnsi-jvm","sdkVersion":"0.5.0","runtime":"jvm"}' \
  https://api.qnsi.heossi.com/billing/v1/sdk/activate
# Expect 401 (INVALID_API_KEY), NOT a 400 Zod schema rejection listing the old enum.
```

See `.claude/rules/sdk-publish-checklist.md` and the sibling
`sdks/python/qnsi/PUBLISH_RUNBOOK.md`.
