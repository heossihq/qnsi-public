# @heossihq/qnsi

## 0.10.0

### Minor Changes

- 32ce869: Add `cryptoInventory.importCbom(document)`, `importSbom(document)` and `importCsv(csv)`,
  which call the new crypto-inventory import routes `POST /crypto/v1/assets/import/cbom`,
  `/import/sbom` and `/import/csv` (CycloneDX 1.6/1.7 CBOM, CycloneDX or SPDX 2.3 JSON SBOM,
  and CSV inventories).
- cbf00e1: Breaking: the generated `client.surface.kms` (`KmsSurfaceClient`) loses the 14 legacy
  KMS archive and escrow write methods, and `QNSI_OPERATIONS` (and so the MCP
  `qnsi_list_operations` / operation execution catalog) drops their 14 operations, from 947
  to 933. kms-service had answered every one of these routes with `410 NOT_RECOVERABLE`
  since 2026-07-26; the routes were deleted on 2026-12-15 and now answer 404, so no call
  to these methods could succeed.

  Removed methods and their `/kms/v2/custody` replacements:
  - `postKeysKeyIdArchive` (`POST /kms/v1/keys/:keyId/archive`): use `postCustodyRecords`.
  - `postArchivedKeysArchivedKeyIdAccess` (`POST /kms/v1/archived-keys/:archivedKeyId/access`):
    no replacement; wrapped legacy material is never returned. Import a recoverable archive
    with `postCustodyLegacyArchivesArchivedKeyIdImport`.
  - `deleteArchivedKeysExpired` (`DELETE /kms/v1/archived-keys/expired`): no replacement;
    legacy archives are retained as audit evidence.
  - `postRecoveryRequests` (`POST /kms/v1/recovery-requests`): use
    `postCustodyLegacyArchivesArchivedKeyIdImport`, then `postCustodyRecoveryRequests`.
  - `postRecoveryRequestsRequestIdApprove`: use `postCustodyRecoveryRequestsRequestIdApprove`.
  - `postRecoveryRequestsRequestIdReject`: use `postCustodyRecoveryRequestsRequestIdReject`.
  - `postRecoveryRequestsRequestIdExecute`: use `postCustodyRecoveryRequestsRequestIdExecute`.
  - `postEscrowKeys` (`POST /kms/v1/escrow/keys`): use `postCustodyRecords`.
  - `postEscrowPolicies` (`POST /kms/v1/escrow/policies`) and `patchEscrowPoliciesPolicyId`
    (`PATCH /kms/v1/escrow/policies/:policyId`): no replacement; custody v2 has no escrow
    policy object.
  - `postEscrowRecoveryInitiate`: use `postCustodyRecoveryRequests`.
  - `postEscrowRecoverySubmitShare`: no replacement; custody v2 recovery is maker-checker
    approval, not share submission. Legacy escrow rows are not recoverable.
  - `postEscrowRecoveryApprove`: use `postCustodyRecoveryRequestsRequestIdApprove`.
  - `postEscrowRecoveryExecute`: use `postCustodyRecoveryRequestsRequestIdExecute`.

  The legacy read methods stay: `getEscrowPolicies`, `getEscrowPoliciesPolicyId`,
  `getEscrowKeys`, `getEscrowRecoveryRequestId`, `getEscrowAudit`, `getArchivedKeys` and
  `getRecoveryRequests`. Use `getCustodyLegacyClassifications` to classify legacy rows.
- 21fb025: Add `qnsi crypto deps [directory]`: reads package-lock.json, npm-shrinkwrap.json,
  pnpm-lock.yaml, yarn.lock, Cargo.lock, poetry.lock, uv.lock, requirements*.txt, go.mod
  and packages.lock.json, prints the dependency set or a CycloneDX 1.6 SBOM with package
  URLs (`--format sbom`), and with `--upload --repo-id <id>` imports it through
  `POST /crypto/v1/assets/import/sbom`, which keeps the known cryptographic libraries.
- 9a396fb: Add `qnsi crypto image <reference>`: pulls a container image over the OCI Distribution
  API (Bearer token challenge; `QNSI_REGISTRY_USERNAME`/`QNSI_REGISTRY_PASSWORD` for private
  registries), verifies every blob digest, applies layer whiteouts and reads the Debian and
  Alpine package databases, the RPM database (rpmdb.sqlite or Berkeley DB, as RHEL,
  Rocky, Alma, Fedora and Amazon Linux use) and every lockfile in the image. `--format sbom` prints a CycloneDX
  1.6 SBOM; `--upload` imports it so the cryptographic libraries enter the inventory. SUSE
  ndb databases are reported as not read.

### Patch Changes

- 35815a4: The KMS surface client gains the BYOHSM connection approval methods (status, approve, reject)
  for connections whose keyPolicy.requireDualControl is true, whose deletion and changes now
  answer 202 pending_approval. Signing documents the PQC Code Signing add-on it requires;
  verification stays open to every plan.
  It also gains the tenant-wide pending approvals list and the BYOK wrapping-key method for
  verified BYOK imports.

## 0.9.1

### Patch Changes

- f125a23: Fix two `qnsi crypto scan` defects in 0.9.0.

  `--format cbom` now emits a document that validates against the official CycloneDX 1.7
  JSON schema. 0.9.0 added `format`, `schemaVersion` and `summary` at the root and
  `postureClass` and `occurrences` on each component, which the schema rejects. Those facts now
  travel in spec-defined places: `qnsi:`-prefixed `properties` (`qnsi:format`,
  `qnsi:schemaVersion` = `3`, `qnsi:ruleSetVersion`, `qnsi:summary:*` in `metadata.properties`;
  `qnsi:postureClass` and `qnsi:occurrences` on each component), and one standard
  `evidence.occurrences` entry (path and line, no source text) per finding. The document also
  gains a `serialNumber`, `version`, `bom-ref`s and the non-deprecated `metadata.tools` form.
  The `--upload` findings payload is unchanged.

  `--output <file>` now writes the file. The program-level `--output <format>` option captured
  the value, so the file was never written. The global option keeps working for every other
  command. `crypto scan --output` now refuses the `table` format and values that are format
  names (`json`, `table`, `yaml`) or blank, instead of silently ignoring them.

## 0.9.0

### Minor Changes

- dee4bc6: Breaking: webhook verification is ML-DSA-65. QNSI now delivers customer webhooks
  (security-monitoring-service, live 2026-12-13) signed with ML-DSA-65 over the delivery
  id, timestamp and exact body bytes. `parseQnsiWebhook({ body, headers })` verifies a
  delivery against the embedded QNSI signing key `qnsi-webhook-2026-12` (SHA3-256
  13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5), or only the keys
  passed in `publicKeys`, enforces a 5-minute replay window, and only then parses the
  body. The HMAC `verifyQnsiWebhookSignature` and the `secret` / `signatureHeader`
  inputs are removed: no QNSI delivery ever used a shared secret. The deprecated
  `parseQnspWebhook`, `verifyQnspWebhookSignature` and `QnspWebhookEvent` aliases are
  removed with them.

  QNSI naming: the CLI, LangChain, LlamaIndex and AutoGen integrations send
  `x-qnsi-tenant-id` / `x-qnsi-tenant` and activate as `qnsi`, `langchain-qnsi`,
  `llamaindex-qnsi` and `autogen-qnsi` (billing accepts both forms). The LangChain tools
  are named `qnsi_*`, and AutoGen workload labels use the `qnsi.heossi.com/` prefix.

## 0.8.0

### Minor Changes

- 19ce12c: The TypeScript SDK `cryptoInventory` client gains `createAcmeCredential` (a single-use
  ACME external-account-binding credential for the tenant authority) and
  `getAcmeDirectoryUrl`. The ACME server itself (RFC 8555, `/acme/:tenantId/*`) runs in
  crypto-inventory-service and is exposed by the edge gateway without a bearer
  credential, because every ACME request is authenticated by a JWS signed with the
  account key and new accounts require the binding. Names outside the tenant namespace
  need http-01 or dns-01 validation with address filtering. This is a private CA: PQC
  and composite private CA available; public browser trust in progress.
- e0b6cc1: The TypeScript SDK `cryptoInventory` client gains private certificate authority
  methods: `createCa`, `listCas`, `issueCertificate`, `issueHybridCertificate`,
  `revokeCertificate`, `listCertificates`, `getCertificate`, `publishCrl`, and the URL
  helpers `getCrlUrl`, `getOcspUrl` and `getCaCertificateUrl`. Issuance accepts an
  idempotency key. The generated surface operations for all SDKs include the new
  `/crypto/v1/pki/*` routes.

  The edge gateway forwards the public `/pki/:tenantId/{ca.pem,crl.der,crl.pem,trust.json,ocsp}`
  paths without a credential so revocation checks work, and keeps every
  `/crypto/v1/pki/*` route authenticated. The cloud portal gains a Certificates page.
  These are private CA features: PQC and composite private CA available; public
  browser trust in progress.
- 27581ad: Add manifest operation discovery across the SDK ecosystem, MCP and editor.
  Generated TypeScript methods accept query and idempotency options and encode
  resource identifiers; include the KMS export-policy denial endpoint. Preserve
  existing methods and compatibility tools. Add MCP operation listing/execution
  and strengthen mandatory verb-aware, per-language catalog contract checks.

  These are source changes, not a claim of published binaries, supported live
  authentication for every catalog entry, or production acceptance. Registry
  publication remains subject to the enterprise assurance gates.

### Patch Changes

- 5ce38c8: Move the released packages' runtime dependencies to current stable.

  `@heossihq/qnsi` takes `commander` 14 to 15, `dotenv` 17 to 18, `@noble/hashes`
  2.3 to 2.4 and `zod` 4.4.3 to 4.6.5. `@heossihq/qnsi-mcp` takes the same `zod`
  bump. `@heossihq/qnsi-agent` receives the `zod` bump too but is on the changesets
  ignore list, so it carries no entry here.

  `commander` and `dotenv` are ordinary dependencies rather than peers, so the
  major bumps are not part of the public contract: consumers resolve the new
  versions transitively and no exported signature changes. The CLI argument
  surface and environment loading behaviour are unchanged, and the typecheck,
  lint, unit and integration suites were re-run for every affected package.
- dd0f6b3: Migrate the supported npm distribution surface from `@heossi` to `@heossihq`.

## 0.5.3

### Patch Changes

- d9ab7af: Bump `@noble/post-quantum` 0.6.0 → 0.6.1 (the SDK's pure-JS / cross-verification PQC provider).

  Cryptographically equivalent to 0.6.0: the regenerated NIST ACVP determinism vectors confirm keygen output is byte-identical (every ML-KEM / ML-DSA / SLH-DSA key SHA-256 matched the 0.6.0 values), and the published conformance run is unchanged (noble 435/435 against the official NIST ACVP test vectors). No API or behavior change - the dependency floor moves to the latest patch.

## 0.3.0

### Minor Changes

- Framework-adapter consolidation: the former standalone satellites
  `@heossihq/qnsi-browser`, `-langchain-qnsp`, `-llamaindex-qnsp`, and
  `-autogen-qnsp` are folded in as subpaths of the one SDK -
  `@heossihq/qnsi/browser` (client-side PQC encryption/signing via
  `@noble/post-quantum`), `@heossihq/qnsi/langchain` (governed-agent
  toolkit), `@heossihq/qnsi/llamaindex` (SSE-X encrypted vector store), and
  `@heossihq/qnsi/autogen` (enclave code executor). Each subpath is
  self-contained (no internal `@heossihq/qnsi-*` workspace deps) and
  preserves the prior behavior, endpoints, SSE-X token crypto, and
  activation `sdkId`s byte-for-byte. Framework integrations
  (`@langchain/core`, `llamaindex`, `autogen`) are **optional**
  `peerDependencies`; `@noble/hashes`/`@noble/post-quantum` are runtime
  deps for the browser + llamaindex SSE-X paths. The four standalone
  packages are deleted (they were never published). Non-breaking: the
  root export and `@heossihq/qnsi/activation` are unchanged.

## 0.2.0

### Minor Changes

- Single-SDK consolidation: completes the `@qnsp` → `@heossihq/qnsi` scope
  migration, folds the CLI in as the `qnsp` bin, and exposes the inlined
  activation client as the `@heossihq/qnsi/activation` subpath. The retired
  standalone satellites (`-cli`, `-browser`, `-sdk-activation`,
  `-langchain-qnsp`, `-llamaindex-qnsp`, `-autogen-qnsp`) are unpublished;
  `@heossihq/qnsi` is the one SDK to install.

## 0.1.0 - 2026-04-30

**Initial release.** The single-package Node.js / TypeScript SDK for QNSP, replacing the 11 per-service `@heossihq/qnsi-*-sdk` packages with one consolidated entry point.

### Why this exists

The previous TypeScript SDK family was fragmented across 11 packages (`@heossihq/qnsi-vault-sdk`, `@heossihq/qnsi-kms-client`, `@heossihq/qnsi-audit-sdk`, `@heossihq/qnsi-auth-sdk`, `@heossihq/qnsi-tenant-sdk`, `@heossihq/qnsi-access-control-sdk`, `@heossihq/qnsi-billing-sdk`, `@heossihq/qnsi-crypto-inventory-sdk`, `@heossihq/qnsi-storage-sdk`, `@heossihq/qnsi-search-sdk`, `@heossihq/qnsi-ai-sdk`). Each ran its own activation handshake, kept its own version, owned its own CHANGELOG, and emitted its own activation telemetry - making it hard to answer simple questions like "did this developer's SDK reach our backend?" or "which SDK install tripped the activation gate?".

`@heossihq/qnsi` collapses that into one package with eleven sub-namespaces, mirroring the `qnsp` Python / Go / Rust SDK shape. One activation, one connection pool, one CHANGELOG, one source of truth - same diagnostic surface as the other-language SDKs.

### Added

- `QnsiClient({ apiKey, baseUrl?, timeoutMs? })` - top-level client. Lazily activates against `/billing/v1/sdk/activate` on first request, reports `sdkId="qnsp"` and `sdkVersion="0.1.0"`.
- Eleven service sub-clients sharing one HTTP pool + one activation cache:
  - `qnsp.vault` (createSecret / getSecret / getSecretVersion / rotateSecret / deleteSecret / listSecretVersions)
  - `qnsp.kms` (createKey / listKeys / getKey / rotateKey / deleteKey / sign / verify / wrap / unwrap)
  - `qnsp.audit` (logEvent / ingestEvents / listEvents)
  - `qnsp.auth` (login / refreshToken / revoke / WebAuthn passkey lifecycle / MFA / SAML / OIDC / risk-based auth)
  - `qnsp.tenant` (CRUD / crypto-policy management / quota / health)
  - `qnsp.access` (RBAC roles, role assignments, checkPermission)
  - `qnsp.billing` (entitlements, usage meters, invoices, credit balance)
  - `qnsp.cryptoInventory` (CBOM: assets, discovery runs, PQC readiness)
  - `qnsp.storage` (PQC-encrypted object storage with SSE-X)
  - `qnsp.search` (encrypted vector search)
  - `qnsp.ai` (model registry, workloads, inference, artifacts)
- `parseQnspWebhook` and `verifyQnspWebhookSignature` - HMAC-SHA-256 verification + replay protection, identical to the helpers in the Python / Go / Rust SDKs.
- Typed error hierarchy: `QnspError`, `QnspNetworkError`, `QnspAuthError`, `QnspApiError`, `QnspWebhookError`.
- Top-level introspection: `tenantId()`, `tier()`, `limits()`, `hasFeature(name)`, `ensureActivated()`.

### Migration

The 11 per-service `@heossihq/qnsi-*-sdk` packages on npm are now `npm deprecate`d to point at `@heossihq/qnsi`. Existing installs continue to work; new code should reach for `@heossihq/qnsi` directly. See the [Migration section in the README](./README.md#migration-from-per-service-sdks) for the import-by-import mapping.

The internal QNSP monorepo continues to use the per-service packages for service-to-service calls; that migration will happen in a separate wave and is invisible to external consumers.
