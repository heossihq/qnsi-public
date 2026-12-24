# @heossihq/qnsi - Node.js / TypeScript SDK for the Quantum-Native Security Infrastructure

[![npm version](https://img.shields.io/npm/v/@heossihq/qnsi.svg)](https://www.npmjs.com/package/@heossihq/qnsi)
[![License](https://img.shields.io/npm/l/@heossihq/qnsi.svg)](./LICENSE)

The official **single-package** Node.js / TypeScript SDK for QNSI. It exposes typed clients for the mounted vault, KMS, audit, auth, tenant, access-control, billing, crypto-inventory, storage, search, and AI routes, plus local PQC utilities and webhook verification. Cross-language SDKs are independently versioned and may expose different contracts.

> **Platform:** <https://qnsi.heossi.com> · **Free tier:** free-forever account at <https://platform.qnsi.heossi.com/sign-in> - 60-second signup, no credit card. Includes 10 GB PQC storage, 50 000 API calls/month, 20 KMS keys, 25 vault secrets.

## Why one package?

Previous TypeScript consumers had to install up to 11 separate `@heossihq/qnsi-*-sdk` packages and keep their versions in sync. `@heossihq/qnsi` collapses that into a single dependency with sub-namespaces:

```ts
import { QnsiClient } from "@heossihq/qnsi";

const qnsi = new QnsiClient({ apiKey: process.env.QNSI_API_KEY! });

await qnsi.vault.createSecret({ ... });   // was @heossihq/qnsi-vault-sdk
await qnsi.kms.sign(keyId, data);          // was @heossihq/qnsi-kms-client
await qnsi.audit.listEvents({ ... });      // was @heossihq/qnsi-audit-sdk
await qnsi.tenant.getTenant(tenantId);     // was @heossihq/qnsi-tenant-sdk
// ...
```

One activation handshake on first use, shared across all 11 sub-clients. One version bump per QNSI release. One CHANGELOG. One source of truth.

## Install

```bash
pnpm add @heossihq/qnsi
```

Requires Node.js ≥ 26.13.1. ESM-first; CommonJS consumers can `await import("@heossihq/qnsi")`.

Five [runnable public scenarios](./examples/README.md) cover KMS sign/verify, vault lifecycle, read-only inventory and CBOM, audit ingestion, and storage round-trip behavior. Run them with a non-production tenant and review each persistent-effect boundary before execution.

## Quick start

```ts
import { QnsiClient } from "@heossihq/qnsi";

const qnsi = new QnsiClient({ apiKey: process.env.QNSI_API_KEY! });

// Vault - PQC-encrypted secret storage
const secret = await qnsi.vault.createSecret({
	name: "openai-api-key",
	payloadB64: Buffer.from("sk-...").toString("base64"),
	algorithm: "ml-kem-768",
});

// KMS - server-side PQC keys
const key = await qnsi.kms.createKey({ algorithm: "ml-dsa-65", purpose: "signing" });
const sig = await qnsi.kms.sign(key.keyId as string, new TextEncoder().encode("hello"));
const ok = await qnsi.kms.verify(key.keyId as string, new TextEncoder().encode("hello"), sig);

// Audit - QNSI records your operations in a hash-chained log; read them with read:audit
const events = await qnsi.audit.listEvents({ limit: 20 });

// Tenant, access, billing, crypto-inventory, storage, search, ai, auth - all on one client
await qnsi.tenant.getTenant(await qnsi.tenantId());
await qnsi.access.checkPermission({ subjectId: "user-1", permission: "vault.read" });
await qnsi.billing.getEntitlements();
```

## Modules

### Manifest operation surface (unreleased source)

`QNSI_OPERATIONS` describes 971 manifest declarations across 15 customer-facing
services (967 distinct service/verb/edge-path contracts, including compatibility
aliases). Generated surface clients preserve their existing methods and add
optional `RequestOptions` for pagination queries and idempotency keys. Generated
path parameters are encoded as single URL segments; empty and dot segments fail
before sending credentials. The KMS export-policy denial endpoint is included.

This catalog is not a live availability claim or a complete typed request/response
schema. Backend validation, tenant authorization and entitlements remain
authoritative. Human-session and browser ceremony endpoints may need their
specific authentication flow rather than an API key. Package publication and
production acceptance of these source changes are **NOT VERIFIED**.

Each sub-namespace wraps one QNSI backend service:

| Sub-client             | Wraps                                              | Key methods                                                                                                                                                                                                                              |
| ---------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `qnsi.vault`           | `services/vault-service` (`/vault/v1`)             | `createSecret`, `getSecret`, `getSecretVersion`, `rotateSecret`, `deleteSecret`, `listSecretVersions`                                                                                                                                    |
| `qnsi.kms`             | `services/kms-service` (`/kms/v1`)                 | `createKey`, `listKeys`, `getKey`, `rotateKey`, `deleteKey`, `sign`, `verify`, `wrap`, `unwrap`                                                                                                                                          |
| `qnsi.audit`           | `services/audit-service` (`/audit/v1`)             | `listEvents` (events are written by QNSI services, not by API keys)                                                                                                                                                                      |
| `qnsi.auth`            | `services/auth-service` (`/auth`)                  | `login`, `refreshToken`, `revoke`, passkey lifecycle including `deletePasskey(credentialId, userId)`, `mfaChallenge` / `mfaVerify`, `federateSAML` / `federateOIDC`, `evaluateRisk`                                                      |
| `qnsi.tenant`          | `services/tenant-service` (`/tenant/v1`)           | `createTenant`, `getTenant`, `updateTenant`, `listTenants`, `getCryptoPolicy`, `upsertCryptoPolicy`, `getCurrentHealth`, `getCurrentQuotas`                                                                                              |
| `qnsi.access`          | `services/access-control-service` (`/access/v1`)   | `createRole`, `getRole`, `listRoles`, `deleteRole`, `assignRole`, `revokeRoleAssignment`, `checkPermission`                                                                                                                              |
| `qnsi.billing`         | `services/billing-service` (`/billing/v1`)         | `getEntitlements`, `ingestMeter`, `ingestMeters`, `listInvoices`, `getInvoice`, `getCreditBalance`                                                                                                                                       |
| `qnsi.cryptoInventory` | `services/crypto-inventory-service` (`/crypto/v1`) | `listAssets`, `getAsset`, `getAssetStats`, `discoverAssets`, `getReadinessScore`; private CA: `createCa`, `listCas`, `issueCertificate`, `issueHybridCertificate`, `revokeCertificate`, `publishCrl`, `createAcmeCredential` (see below) |
| `qnsi.storage`         | `services/storage-service` (`/storage/v1`)         | `putObject`, `getObject` (returns `[bytes, descriptor]`), `deleteObject`, `listObjects`, `listBuckets`                                                                                                                                   |
| `qnsi.search`          | `services/search-service` (`/search/v1`)           | `createIndex`, `listIndexes`, `deleteIndex`, `upsertVectors`, `query`                                                                                                                                                                    |
| `qnsi.ai`              | `services/ai-orchestrator` (`/ai/v1`)              | model registry, deployments, workloads, inference, artifacts                                                                                                                                                                             |

### Private certificate authority

`qnsi.cryptoInventory` drives your workspace's post-quantum private CA: `createCa`, `listCas`,
`issueCertificate`, `issueHybridCertificate`, `revokeCertificate`, `listCertificates`,
`getCertificate`, `publishCrl` and `createAcmeCredential`. The public material needs no
credential: `getCaCertificateUrl`, `getCrlUrl`, `getOcspUrl` and `getAcmeDirectoryUrl`
return the URLs.

An API key reads by default. Write calls need a scope on the key:

| Scope       | Lets the key                                                          |
| ----------- | --------------------------------------------------------------------- |
| `write:pki` | `issueCertificate`, `issueHybridCertificate`                          |
| `admin:pki` | `createCa`, `revokeCertificate`, `publishCrl`, `createAcmeCredential` |

A key never holds more than its owner: a member may create a key with `write:pki`, and only
a workspace administrator or owner may create one with `admin:pki`. Without the scope the call
fails with `403`.

### Strict write contracts

AI model registration requires `modelType`; deployment requires `modelId` and `environment`; workload submission requires scheduling, image, command, environment, resources, artifacts, and a signed manifest; inference uses `modelDeploymentId`; artifact registration uses `documentId` and `version`. Billing meters require source, meter type, quantity, unit, timestamp, and the complete security envelope; the SDK wraps both single and batch requests in `{ meters: [...] }` and binds each meter to the activated tenant. Tenant creation requires `name`, `slug`, and a complete security envelope and uses `plan`; tenant updates also require the security envelope.

## Verifying inbound webhooks

QNSI signs every webhook delivery with **ML-DSA-65** (FIPS 204). The SDK ships the published
QNSI signing key (`qnsi-webhook-2026-12`, SHA3-256 fingerprint
`13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5`), so a receiver needs no
secret. Pass the **raw body** and the request headers:

```ts
import { parseQnsiWebhook, QnsiWebhookError } from "@heossihq/qnsi";

app.post("/webhooks/qnsi", express.raw({ type: "application/json" }), (req, res) => {
	try {
		const event = parseQnsiWebhook({ body: req.body, headers: req.headers });
		if (event.eventType === "security.threat.detected.v1") {
			// event.webhookId is the same on every retry: use it to ignore duplicates.
		}
		res.sendStatus(204);
	} catch (err) {
		if (err instanceof QnsiWebhookError) {
			res.status(400).send(err.reason);
		} else {
			throw err;
		}
	}
});
```

`parseQnsiWebhook` checks the signature over the delivery id, the timestamp and the exact body
bytes against the trusted key named by `X-QNSI-Signature-Key-Id`, refuses a timestamp outside a
5-minute window (`MAX_WEBHOOK_SKEW_MS`, or `maxSkewMs`), and only then parses the body. Pass
`publicKeys` to trust a different key set; only the keys you pass are then trusted. Delivery
format, events and retries: https://docs.qnsi.heossi.com/integrations/webhooks.

## Error handling

All errors descend from `QnsiError`:

| Class              | When                                                   |
| ------------------ | ------------------------------------------------------ |
| `QnsiNetworkError` | DNS, TLS, timeout, or connection failure               |
| `QnsiAuthError`    | API key rejected at activation                         |
| `QnsiApiError`     | A service returned 4xx/5xx with a structured body      |
| `QnsiWebhookError` | HMAC mismatch, expired timestamp, malformed body, etc. |

```ts
import { QnsiApiError, QnsiNetworkError } from "@heossihq/qnsi";

try {
	await qnsi.vault.getSecret("missing");
} catch (err) {
	if (err instanceof QnsiApiError) console.log("HTTP", err.statusCode, err.code);
	else if (err instanceof QnsiNetworkError) console.log("could not reach QNSI:", err.message);
	else throw err;
}
```

## Activation + tier introspection

`QnsiClient` performs a one-shot handshake against `/billing/v1/sdk/activate` on first use. The result is cached in memory; subsequent calls reuse it until ~60 s before expiry. You can inspect the current activation:

```ts
await qnsi.tenantId(); // resolved tenant
await qnsi.tier(); // plan tier
await qnsi.limits(); // full limits dict
await qnsi.hasFeature("sseEnabled"); // convenience boolean

// Force the handshake at startup so you fail fast on a bad key:
await qnsi.ensureActivated();
```

If the activation token is rotated server-side, the SDK invalidates its cache and retries the originating request once on a 401.

## Migration from per-service SDKs

The legacy per-service packages are **deprecated** in favour of `@heossihq/qnsi`. They are not being republished under the `@heossihq` scope; new code should use this consolidated package.

| Before                         | After                                                           |
| ------------------------------ | --------------------------------------------------------------- |
| Legacy `VaultClient`           | `import { QnsiClient } from "@heossihq/qnsi"` then `qnsi.vault` |
| Legacy `KmsClient`             | `qnsi.kms`                                                      |
| Legacy `AuthClient`            | `qnsi.auth`                                                     |
| Legacy `TenantClient`          | `qnsi.tenant`                                                   |
| Legacy `AccessControlClient`   | `qnsi.access`                                                   |
| Legacy `BillingClient`         | `qnsi.billing`                                                  |
| Legacy `CryptoInventoryClient` | `qnsi.cryptoInventory`                                          |
| Legacy `StorageClient`         | `qnsi.storage`                                                  |
| Legacy `SearchClient`          | `qnsi.search`                                                   |
| Legacy `AiOrchestratorClient`  | `qnsi.ai`                                                       |
| Legacy `AuditClient`           | `qnsi.audit`                                                    |

The constructor signature is simpler - one `apiKey` for everything, instead of a per-service config:

```ts
// One package, one activation, one client
import { QnsiClient } from "@heossihq/qnsi";

const qnsi = new QnsiClient({ apiKey });
// qnsi.vault, qnsi.kms, qnsi.audit, ... all share one connection pool + one activation cache
```

The historical per-service packages and `@heossihq/qnsi` are independently versioned. Review each typed request contract while migrating; do not assume historical packages or other language SDKs have identical wire shapes.

## License

Apache-2.0. See [LICENSE](./LICENSE).
