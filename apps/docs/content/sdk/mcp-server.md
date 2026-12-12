---

title: MCP Server (hosted)
version: 0.2.0
last_updated: 2026-11-29
copyright: © 2025-2026 HEOSSI. All rights reserved.
license: Apache-2.0
source_files:

- /apps/cloud/app/api/mcp/route.ts
- /apps/cloud/lib/mcp-server.ts
- /apps/cloud/app/.well-known/mcp/server-card.json/route.ts

---

# MCP Server (hosted)

QNSI runs a Model Context Protocol server for AI assistants. It exposes tenant-scoped tools for KMS, HSPK, vault, crypto posture, audit, search, tenant, billing, and platform health, using the same entitlement model as the rest of the platform.

```text
https://cloud.qnsi.heossi.com/api/mcp
```

- Transport: Streamable HTTP.
- Authentication: a QNSI API key as a bearer token in the `Authorization` header. A request without one is refused with 401.
- Live tool list: the server card at `https://cloud.qnsi.heossi.com/.well-known/mcp/server-card.json`, generated from the tools the server registers.

## Local (stdio) package

The npm package `@heossihq/qnsi-mcp` 0.4.0 does not install: it was published with a monorepo-only `workspace:*` dependency, so `npm install` fails with `Unsupported URL Type "workspace:"`. It is not offered until a fixed release is published and verified. Use the hosted server.

## Check it yourself

This request returns the server's name and version. The same request without the `Authorization` header is refused with 401.

```bash
curl -s https://cloud.qnsi.heossi.com/api/mcp \
  -H "Authorization: Bearer $QNSI_API_KEY" \
  -H "content-type: application/json" \
  -H "accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
```

## Client configuration

Create an API key at `https://cloud.qnsi.heossi.com/api-keys` and export it as `QNSI_API_KEY`. Keep real keys out of committed files.

### Claude Code

```bash
claude mcp add --transport http qnsi https://cloud.qnsi.heossi.com/api/mcp \
  --header "Authorization: Bearer $QNSI_API_KEY"
```

### Cursor

`~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project:

```json
{
	"mcpServers": {
		"qnsi": {
			"url": "https://cloud.qnsi.heossi.com/api/mcp",
			"headers": { "Authorization": "Bearer ${env:QNSI_API_KEY}" }
		}
	}
}
```

### VS Code (GitHub Copilot)

`.mcp.json` in the workspace, or `~/.copilot/mcp-config.json`:

```json
{
	"mcpServers": {
		"qnsi": {
			"type": "http",
			"url": "https://cloud.qnsi.heossi.com/api/mcp",
			"headers": { "Authorization": "Bearer ${QNSI_API_KEY}" },
			"tools": ["*"]
		}
	}
}
```

Any other MCP client that supports Streamable HTTP and a custom `Authorization` header can use the same endpoint.

## Tool surface

The hosted server registers **17 tenant-scoped tools**. The server card is the authoritative list.

Until 2026-12-13 these tools were named `qnsp_*`. A call under an old name, such as `qnsp_kms_list_keys`, is still answered by the tool with the same suffix, so saved client configurations keep working. New configurations should use the `qnsi_*` names.

| Tool                       | Area           | Description                                                                                                                   | Plan gate in the server   |
| -------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `qnsi_kms_generate_key`    | KMS            | Generate a key under the tenant's crypto policy. KEM keys are ML-KEM or FrodoKEM; HQC is refused; root/master keys are symmetric only. | None                      |
| `qnsi_kms_list_keys`       | KMS            | List keys in the tenant.                                                                                                      | None                      |
| `qnsi_kms_get_key`         | KMS            | Retrieve a key's metadata (no private key material).                                                                          | None                      |
| `qnsi_kms_rotate_key`      | KMS            | Rotate a key; prior versions are retained.                                                                                    | None                      |
| `qnsi_kms_hspk_seal`       | KMS / HSPK     | Generate an ML-DSA keypair and seal its private key under an RSA-OAEP custody key in a customer-provisioned HSM.              | Needs a customer HSM      |
| `qnsi_kms_hspk_sign`       | KMS / HSPK     | Unseal through the HSM custody key and sign with ML-DSA in QNSI software, outside the module.                                 | Needs a customer HSM      |
| `qnsi_vault_create_secret` | Vault          | Store a secret in the tenant's vault.                                                                                         | Vault enabled on the plan |
| `qnsi_vault_get_secret`    | Vault          | Retrieve a vault secret.                                                                                                      | Vault enabled on the plan |
| `qnsi_vault_list_secrets`  | Vault          | List vault secrets.                                                                                                           | Vault enabled on the plan |
| `qnsi_crypto_scan`         | Crypto posture | Run the tenant's configured discovery connectors and return the discovery runs; accepts no input.                             | None                      |
| `qnsi_crypto_inventory`    | Crypto posture | List crypto assets (CBOM).                                                                                                    | None                      |
| `qnsi_crypto_readiness`    | Crypto posture | Return the tenant's PQC readiness.                                                                                            | None                      |
| `qnsi_audit_query`         | Audit          | Query the tenant's tamper-evident audit trail.                                                                                | None                      |
| `qnsi_search_query`        | Search         | Run a searchable symmetric-encryption (SSE-X) query.                                                                          | SSE-X enabled on the plan |
| `qnsi_tenant_info`         | Tenant         | Show the tenant's configuration.                                                                                              | None                      |
| `qnsi_billing_status`      | Billing        | Show tier, limits, and the upgrade URL.                                                                                       | None                      |
| `qnsi_platform_health`     | Platform       | Show platform health through the edge gateway.                                                                                | None                      |

"Plan gate in the server" is the check the MCP server makes before calling the API; a gated call returns an "upgrade required" message with a link to `https://cloud.qnsi.heossi.com/billing`. The edge gateway enforces entitlements and API-key scopes on every route as well, so a tool with no server-side gate can still be refused by the edge.

## Authentication and entitlements

Before serving tool calls, the server activates against QNSI with your API key and resolves the tenant, billing tier, entitlements, and limits. Tool calls then go through the public edge with the same key, so the key's scopes and the tenant's plan apply exactly as they do to a direct API call.

Use a tenant API key for assistant or workload automation. For shared or durable enterprise automation, prefer a tenant-owned machine identity instead of a personal token.

## Transport boundary

The hosted server is reached over QNSI's public HTTPS endpoint, which terminates at a managed AWS edge negotiating hybrid TLS. MCP availability and PQC operation semantics do not prove end-to-end PQC transport.

## Related docs

- [SDK Overview](./overview)
- [Quickstart](/quickstart)
