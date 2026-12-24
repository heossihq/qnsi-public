---

title: Node.js SDK
version: 0.7.0
last_updated: 2026-11-03
copyright: © 2026 HEOSSI. All rights reserved.
---

> **Note** - As of 2026-04-30, the per-service `@heossihq/qnsi-vault-sdk` package is consolidated into the unified `@heossihq/qnsi` SDK (one package per language). New integrations should use:
>
> ```typescript
> import { QnsiClient } from "@heossihq/qnsi";
> const qnsi = new QnsiClient({ apiKey: process.env.QNSI_API_KEY! });
> await qnsi.vault./* method */(...);
> ```
>
> See [SDK overview](../sdk/) for the consolidated package. The per-service shapes documented below remain accurate at the wire level (REST/gRPC) and are kept for reference.

# Node.js SDK

The official QNSI TypeScript / Node.js SDK ships as a single package - `@heossihq/qnsi` - covering vault, kms, audit, auth, tenant, access-control, billing, crypto-inventory, storage, search, and ai-orchestrator, plus webhook signature verification. It mirrors the `qnsi` Python / Go / Rust / JVM SDKs byte-for-byte over the same wire contracts.

## Installation

```bash
pnpm add @heossihq/qnsi
```

npm and yarn are also supported:

```bash
npm install @heossihq/qnsi
# or
yarn add @heossihq/qnsi
```

## Requirements

- Node.js 26.13.1 LTS or later
- TypeScript 5.0+ (optional but recommended)

## Quick start

```typescript
import { QnsiClient } from "@heossihq/qnsi";

const qnsi = new QnsiClient({ apiKey: process.env.QNSI_API_KEY! });

// Vault - store a PQC-encrypted secret
const secret = await qnsi.vault.createSecret({
	name: "openai-api-key",
	payloadB64: Buffer.from("sk-...").toString("base64"),
	algorithm: "ml-kem-768",
});

// KMS - generate a signing key and sign
const key = await qnsi.kms.createKey({ algorithm: "ml-dsa-65", purpose: "signing" });
const signature = await qnsi.kms.sign(key.keyId, new TextEncoder().encode("hello"));

// Audit - QNSI records your operations in a hash-chained log; read them with read:audit
const events = await qnsi.audit.listEvents({ limit: 20 });
```

Get a free API key at <https://platform.qnsi.heossi.com/sign-in>.

## TypeScript support

The package ships full TypeScript types; no separate `@types/*` install is needed.

```typescript
import type { QnsiClientOptions, CreateSecretRequest } from "@heossihq/qnsi";
```

## ESM and CommonJS

`@heossihq/qnsi` is published as ESM. CommonJS consumers can use a dynamic import:

```javascript
// ESM
import { QnsiClient } from "@heossihq/qnsi";

// CommonJS - dynamic import only
const { QnsiClient } = await import("@heossihq/qnsi");
```

## Sub-clients

`QnsiClient` exposes one sub-client per backend service:

| Sub-client             | Surface                                              |
| ---------------------- | ---------------------------------------------------- |
| `qnsi.vault`           | Secret storage, versioning, rotation                 |
| `qnsi.kms`             | PQC key generation, sign, verify, wrap, unwrap       |
| `qnsi.audit`           | Append events, query the chain, fetch evidence packs |
| `qnsi.auth`            | Login, refresh, revoke, WebAuthn, PAT                |
| `qnsi.tenant`          | Provision tenants, manage crypto policy              |
| `qnsi.access`          | RBAC roles, permissions, assignments                 |
| `qnsi.billing`         | Subscriptions, entitlements, meters                  |
| `qnsi.cryptoInventory` | CBOM / cryptographic asset inventory                 |
| `qnsi.storage`         | PQC-encrypted object storage                         |
| `qnsi.search`          | Vector search with SSE-X                             |
| `qnsi.ai`              | AI orchestration, enclave inference                  |

All sub-clients share the same `apiKey`, telemetry, and retry configuration.

## Webhook signature verification

QNSI signs webhook deliveries with ML-DSA-65; the SDK ships the published signing key. Pass the
raw body and the request headers:

```typescript
import { parseQnsiWebhook } from "@heossihq/qnsi";

const event = parseQnsiWebhook({ body: rawBody, headers: req.headers });
```

It throws `QnsiWebhookError` unless the signature verifies and the timestamp is within 5 minutes.
See [Webhooks](/integrations/webhooks) for the delivery format and events.

## Migration from per-service SDKs

Earlier releases shipped per-service packages (`@heossihq/qnsi-vault-sdk`, `@heossihq/qnsi-kms-sdk`, etc.). Those are deprecated on npm; `@heossihq/qnsi` is the single canonical entry point. The wire contract is unchanged - only the import surface and field names have been unified across languages (`payloadB64`, `payload_b64`, `PayloadB64`).
