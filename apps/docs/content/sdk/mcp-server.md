---

title: MCP Server
version: 0.3.0
last_updated: 2026-12-19
copyright: © 2025-2026 HEOSSI. All rights reserved.
license: Apache-2.0
source_files:

- /packages/mcp-server/src/index.ts
- /packages/mcp-server/src/tools.ts
- /packages/mcp-server/server.json

---

# MCP Server

QNSI publishes a Model Context Protocol server for AI assistants: the npm package `@heossihq/qnsi-mcp` 0.7.0. It runs on your machine over stdio and calls the QNSI API at `https://api.qnsi.heossi.com` directly with your API key. It exposes tenant-scoped tools for KMS, HSPK, vault, storage, crypto posture, audit, search, access control, tenant, billing, conformance, and platform health, using the same entitlement model as the rest of the platform.

- Transport: stdio. There is no hosted endpoint: the hosted server at `cloud.qnsi.heossi.com` was removed with the Cloud portal on 2026-12-19.
- Authentication: the API key in `QNSI_API_KEY`. `QNSI_PLATFORM_URL` defaults to `https://api.qnsi.heossi.com`. Without a key the server refuses to start.
- Requirements: Node.js 26.13.1 or later.

## Install

```bash
pnpm add --global @heossihq/qnsi-mcp@0.7.0
```

Or let your client start it with `npx -y @heossihq/qnsi-mcp@0.7.0`, as in the configurations below.

Version 0.4.0 did not install (it was published with a monorepo-only `workspace:*` dependency); 0.5.0 and later do. A clean install from npm and a real tool call against production are re-checked by `scripts/verify/mcp-npm-install-prod.mjs --registry` in the QNSI repository.

## Client configuration

Create an API key at `https://platform.qnsi.heossi.com/identity/tokens` and export it as `QNSI_API_KEY`. Keep real keys out of committed files.

### Claude Code

```bash
claude mcp add qnsi --env QNSI_API_KEY=$QNSI_API_KEY \
  -- npx -y @heossihq/qnsi-mcp@0.7.0
```

### Cursor

`~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project:

```json
{
	"mcpServers": {
		"qnsi": {
			"command": "npx",
			"args": ["-y", "@heossihq/qnsi-mcp@0.7.0"],
			"env": { "QNSI_API_KEY": "${env:QNSI_API_KEY}" }
		}
	}
}
```

### VS Code

`.vscode/mcp.json`. The QNSI VS Code extension's "Configure MCP" command writes this for you:

```json
{
	"servers": {
		"qnsi": {
			"type": "stdio",
			"command": "npx",
			"args": ["-y", "@heossihq/qnsi-mcp@0.7.0"],
			"env": { "QNSI_API_KEY": "${input:qnsi-api-key}" }
		}
	}
}
```

Any other MCP client that can start a stdio server and pass an environment variable can use the same package.

### Check it

Ask the assistant to run `qnsi_platform_health`. It returns platform health through the edge gateway.

## Tool surface

The server registers **30 tenant-scoped tools**.

Until 2026-12-13 these tools were named `qnsp_*`. A call under an old name, such as `qnsp_kms_list_keys`, is still answered by the tool with the same suffix, so saved client configurations keep working. New configurations should use the `qnsi_*` names.

| Tool                         | Area           | Description                                                                                                                            | Plan gate in the server   |
| ---------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `qnsi_list_operations`       | Catalog        | Search the manifest-declared QNSI operation catalog (source discovery, not live availability).                                         | None                      |
| `qnsi_call_operation`        | Catalog        | Call an operation found with `qnsi_list_operations`; authentication, policy and tenant binding still apply.                            | None                      |
| `qnsi_kms_generate_key`      | KMS            | Generate a key under the tenant's crypto policy. KEM keys are ML-KEM or FrodoKEM; HQC is refused; root/master keys are symmetric only. | None                      |
| `qnsi_kms_list_keys`         | KMS            | List keys in the tenant.                                                                                                               | None                      |
| `qnsi_kms_get_key`           | KMS            | Retrieve a key's metadata (no private key material).                                                                                   | None                      |
| `qnsi_kms_rotate_key`        | KMS            | Rotate a key; prior versions are retained.                                                                                             | None                      |
| `qnsi_kms_hspk_seal`         | KMS / HSPK     | Generate an ML-DSA keypair and seal its private key under an RSA-OAEP custody key in a customer-provisioned HSM.                       | Needs a customer HSM      |
| `qnsi_kms_hspk_sign`         | KMS / HSPK     | Unseal through the HSM custody key and sign with ML-DSA in QNSI software, outside the module.                                          | Needs a customer HSM      |
| `qnsi_vault_create_secret`   | Vault          | Store a secret in the tenant's vault.                                                                                                  | Vault enabled on the plan |
| `qnsi_vault_get_secret`      | Vault          | Retrieve a vault secret.                                                                                                               | Vault enabled on the plan |
| `qnsi_vault_list_secrets`    | Vault          | List vault secrets.                                                                                                                    | Vault enabled on the plan |
| `qnsi_storage_list_buckets`  | Storage        | List encrypted storage buckets.                                                                                                        | None                      |
| `qnsi_storage_list_objects`  | Storage        | List objects in a bucket.                                                                                                              | None                      |
| `qnsi_storage_put_object`    | Storage        | Store an object under envelope encryption.                                                                                             | None                      |
| `qnsi_storage_get_object`    | Storage        | Fetch and decrypt an object.                                                                                                           | None                      |
| `qnsi_crypto_scan`           | Crypto posture | Run the tenant's configured discovery connectors and return the discovery runs; accepts no input.                                      | None                      |
| `qnsi_crypto_inventory`      | Crypto posture | List crypto assets (CBOM).                                                                                                             | None                      |
| `qnsi_crypto_readiness`      | Crypto posture | Return the tenant's PQC readiness.                                                                                                     | None                      |
| `qnsi_audit_query`           | Audit          | Query the tenant's tamper-evident audit trail.                                                                                         | None                      |
| `qnsi_search_query`          | Search         | Run a searchable symmetric-encryption (SSE-X) query.                                                                                   | SSE-X enabled on the plan |
| `qnsi_search_list_indexes`   | Search         | List encrypted search indexes.                                                                                                         | None                      |
| `qnsi_search_vector_query`   | Search         | Run a vector similarity query against an encrypted index.                                                                              | None                      |
| `qnsi_access_list_roles`     | Access control | List access-control roles.                                                                                                             | None                      |
| `qnsi_tenant_info`           | Tenant         | Show the tenant's configuration.                                                                                                       | None                      |
| `qnsi_billing_status`        | Billing        | Show tier, limits, and the upgrade URL.                                                                                                | None                      |
| `qnsi_billing_entitlements`  | Billing        | Show the tenant's resolved entitlements.                                                                                               | None                      |
| `qnsi_billing_list_invoices` | Billing        | List invoices.                                                                                                                         | None                      |
| `qnsi_conformance_stats`     | Conformance    | Show the tenant's L0 to L3 conformance posture against pinned NIST ACVP vectors.                                                       | None                      |
| `qnsi_platform_health`       | Platform       | Show platform health through the edge gateway.                                                                                         | None                      |
| `qnsi_api_request`           | Platform       | Call any customer-facing edge route (`/proxy/...`); the edge enforces authentication, tenant scope and entitlements.                   | None                      |

"Plan gate in the server" is the check the MCP server makes before calling the API; a gated call returns an "upgrade required" message with a link to `https://platform.qnsi.heossi.com/billing`. The edge gateway enforces entitlements and API-key scopes on every route as well, so a tool with no server-side gate can still be refused by the edge.

## Authentication and entitlements

Before serving tool calls, the server activates against QNSI with your API key and resolves the tenant, billing tier, entitlements, and limits. Tool calls then go through the public edge with the same key, so the key's scopes and the tenant's plan apply exactly as they do to a direct API call.

Use a tenant API key for assistant or workload automation. For shared or durable enterprise automation, prefer a tenant-owned machine identity instead of a personal token.

## Transport boundary

The server reaches QNSI over the public HTTPS endpoint `https://api.qnsi.heossi.com`, which terminates at a managed AWS edge negotiating hybrid TLS. MCP availability and PQC operation semantics do not prove end-to-end PQC transport.

## Related docs

- [SDK Overview](./overview)
- [Quickstart](/quickstart)
