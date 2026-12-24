# @heossihq/qnsi-mcp

## 0.7.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [32ce869]
- Updated dependencies [cbf00e1]
- Updated dependencies [35815a4]
- Updated dependencies [21fb025]
- Updated dependencies [9a396fb]
  - @heossihq/qnsi@0.10.0

## 0.6.1

### Patch Changes

- 6ece056: package.json carries `mcpName: io.github.heossihq/qnsi`, which the Official MCP Registry
  requires to prove that the npm package belongs to the registered server.
- Updated dependencies [f125a23]
  - @heossihq/qnsi@0.9.1

## 0.6.0

### Minor Changes

- dee4bc6: The 27 remaining `qnsp_*` tools are listed as `qnsi_*`. A tools/call under an old name
  is still answered by the tool with the same suffix, so saved client configurations
  keep working. The server sends `x-qnsi-tenant-id` / `x-qnsi-tenant`.

### Patch Changes

- Updated dependencies [dee4bc6]
  - @heossihq/qnsi@0.9.0

## 0.5.0

### Minor Changes

- Key generation describes what QNSI KMS really accepts: ML-KEM or FrodoKEM for key
  encapsulation, ML-DSA, SLH-DSA, FN-DSA (Falcon), MAYO, UOV or SNOVA for signatures. The
  0.4.0 text listed HQC, BIKE and Classic McEliece, which KMS refuses; the hqc and bike
  keywords are removed. The package now ships the Apache-2.0 license text (0.4.0 shipped a
  pointer file instead), its homepage is https://qnsi.heossi.com, and its @heossihq/qnsi
  dependency is a published version (0.4.0 shipped "workspace:*", which could not install).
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
- 8101163: Register the full-surface edge passthrough tool under the current brand as
  `qnsi_api_request`. No released version implemented this tool - `0.4.0`
  documented it in its README but did not register it - so no existing client
  configuration can be relying on the former name. The 27 tools that `0.4.0`
  actually implements keep their published names so installed clients continue to
  work; that rename is tracked as an unresolved migration in
  `docs/operations/heossi-identity-cutover.md`.
- dd0f6b3: Migrate the supported npm distribution surface from `@heossi` to `@heossihq`.
- Updated dependencies [19ce12c]
- Updated dependencies [e0b6cc1]
- Updated dependencies [5ce38c8]
- Updated dependencies [27581ad]
- Updated dependencies [dd0f6b3]
  - @heossihq/qnsi@0.8.0

## 0.4.1

### Patch Changes

- Publish the implemented `qnsi_api_request` tool alongside the 27 preserved
  compatibility tools.
- Replace the stale 17-tool registry description with capability-based copy and
  point the package homepage at the QNSI product site.

## 0.1.6

### Patch Changes

- Updated dependencies [d9ab7af]
  - @heossihq/qnsi@0.5.3

## 0.1.4

### Patch Changes

- Re-point activation off the unpublished `@heossihq/qnsi-sdk-activation`
  onto `@heossihq/qnsi/activation`, so `npm i @heossihq/qnsi-mcp` resolves
  cleanly (the prior 0.1.3 depended on a now-unpublished package).
- Updated dependencies
  - @heossihq/qnsi@0.2.0

## 0.1.2

### Patch Changes

- Initial tracked CHANGELOG entry. Earlier 0.1.0 and 0.1.1 releases shipped
  the Model Context Protocol server exposing QNSI platform capabilities
  (identity, KMS, vault, storage, search, audit, crypto-inventory, access
  control, billing, tenant) as MCP tools consumable by ChatGPT, Claude
  Desktop, Cursor, Windsurf, and any MCP-compatible client.
- All subsequent releases will be driven by Changesets. See
  https://docs.qnsi.heossi.com/sdk/mcp-server for current capabilities,
  connection strings, and authentication flows.
