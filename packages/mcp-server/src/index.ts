#!/usr/bin/env node

/**
 * QNSI MCP Server
 *
 * Post-quantum cryptography tools for AI assistants.
 * Connects to the QNSI platform via edge gateway, authenticates with an API key,
 * and exposes tier-gated tools for KMS, Vault, Crypto Inventory, Audit, Search,
 * and platform management.
 *
 * Usage (stdio):
 *   Set the compatibility API-key variable, then run qnsi-mcp
 *
 * Configuration:
 *   API-key compatibility variable - Required. Get one at https://platform.qnsi.heossi.com/identity/tokens
 *   Platform-URL compatibility variable - Optional. Defaults to https://api.qnsi.heossi.com
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

import { ApiClient } from "./api-client.js";
import { SessionManager } from "./session.js";
import type { ToolContext } from "./tools.js";
import * as tools from "./tools.js";

export { PACKAGE_VERSION } from "./version.js";

import { PACKAGE_VERSION } from "./version.js";

export function registerTools(server: McpServer, ctx: ToolContext): void {
	server.tool(
		"qnsi_list_operations",
		"Search the manifest-declared QNSI operation catalog. This is source discovery, not live availability or authorization proof. Paginate with offset/limit.",
		tools.listOperationsSchema.shape,
		async (input) => tools.listOperations(tools.listOperationsSchema.parse(input)),
	);
	server.tool(
		"qnsi_call_operation",
		"Call an operation discovered by qnsi_list_operations, with encoded path parameters, JSON body, query options, and idempotency. Authentication, policy, tenant binding, and entitlements are enforced by the backend; writes can have persistent effects.",
		tools.callOperationSchema.shape,
		async (input) => tools.callOperation(ctx, tools.callOperationSchema.parse(input)),
	);
	server.tool(
		"qnsi_kms_generate_key",
		// The catalog is 69 algorithms (24 KEMs + 45 signatures across 12 families).
		// HQC (3 parameter sets) is never offered (founder decision 2026-07-08).
		// CROSS (18 parameter sets, 1 family) was removed by HEOSSI product decision
		// (2026-11-04). An MCP tool description is a PUBLIC, machine-readable surface:
		// it is exactly what an AI agent reads to decide what QNSI can do, and then
		// repeats to a user, so the count must stay true.
		"Generate a new post-quantum cryptographic key pair. Key-encapsulation keys are ML-KEM or FrodoKEM (other KEMs are refused); signature keys are ML-DSA, SLH-DSA, FN-DSA (Falcon), MAYO, UOV or SNOVA, as the tenant's crypto policy allows.",
		{
			algorithm: tools.kmsGenerateKeySchema.shape.algorithm,
			label: tools.kmsGenerateKeySchema.shape.label,
			metadata: tools.kmsGenerateKeySchema.shape.metadata,
		},
		async (input) => tools.kmsGenerateKey(ctx, tools.kmsGenerateKeySchema.parse(input)),
	);
	server.tool(
		"qnsi_kms_list_keys",
		"List PQC keys in your tenant's key store.",
		{ limit: tools.kmsListKeysSchema.shape.limit },
		async (input) => tools.kmsListKeys(ctx, tools.kmsListKeysSchema.parse(input)),
	);
	server.tool(
		"qnsi_kms_get_key",
		"Get details of a specific PQC key by ID.",
		{ keyId: tools.kmsGetKeySchema.shape.keyId },
		async (input) => tools.kmsGetKey(ctx, tools.kmsGetKeySchema.parse(input)),
	);
	server.tool(
		"qnsi_kms_rotate_key",
		"Rotate a PQC key - generates a new version while preserving the key ID.",
		{ keyId: tools.kmsRotateKeySchema.shape.keyId },
		async (input) => tools.kmsRotateKey(ctx, tools.kmsRotateKeySchema.parse(input)),
	);
	server.tool(
		"qnsi_kms_hspk_seal",
		"HSM-Sealed Post-Quantum Keys (HSPK): generate an ML-DSA-44, ML-DSA-65, or ML-DSA-87 keypair and seal its private key under a non-extractable HSM RSA-OAEP custody key. The HSM protects custody at rest; QNSI performs ML-DSA outside the module. Requires a qualified customer-provisioned PKCS#11 connection with an RSA encrypt/decrypt key. Returns the public key and an opaque sealedKey the caller stores.",
		{
			connectionId: tools.kmsHspkSealSchema.shape.connectionId,
			keyId: tools.kmsHspkSealSchema.shape.keyId,
			algorithm: tools.kmsHspkSealSchema.shape.algorithm,
			oaepHash: tools.kmsHspkSealSchema.shape.oaepHash,
		},
		async (input) => tools.kmsHspkSeal(ctx, tools.kmsHspkSealSchema.parse(input)),
	);
	server.tool(
		"qnsi_kms_hspk_sign",
		"HSPK: unseal a previously sealed ML-DSA private key via the HSM and sign a message in QNSI software. The private key exists in plaintext only transiently in memory during signing. Pass the sealedKey object returned by qnsi_kms_hspk_seal.",
		{
			connectionId: tools.kmsHspkSignSchema.shape.connectionId,
			keyId: tools.kmsHspkSignSchema.shape.keyId,
			sealedKey: tools.kmsHspkSignSchema.shape.sealedKey,
			message: tools.kmsHspkSignSchema.shape.message,
			oaepHash: tools.kmsHspkSignSchema.shape.oaepHash,
		},
		async (input) => tools.kmsHspkSign(ctx, tools.kmsHspkSignSchema.parse(input)),
	);
	server.tool(
		"qnsi_vault_create_secret",
		"Store a secret in the quantum-safe encrypted vault.",
		{
			name: tools.vaultCreateSecretSchema.shape.name,
			value: tools.vaultCreateSecretSchema.shape.value,
			metadata: tools.vaultCreateSecretSchema.shape.metadata,
		},
		async (input) => tools.vaultCreateSecret(ctx, tools.vaultCreateSecretSchema.parse(input)),
	);
	server.tool(
		"qnsi_vault_get_secret",
		"Retrieve a secret from the quantum-safe vault by ID.",
		{ secretId: tools.vaultGetSecretSchema.shape.secretId },
		async (input) => tools.vaultGetSecret(ctx, tools.vaultGetSecretSchema.parse(input)),
	);
	server.tool(
		"qnsi_vault_list_secrets",
		"List secrets in the quantum-safe vault.",
		{ limit: tools.vaultListSecretsSchema.shape.limit },
		async (input) => tools.vaultListSecrets(ctx, tools.vaultListSecretsSchema.parse(input)),
	);
	server.tool(
		"qnsi_crypto_scan",
		"Run the tenant's configured cryptographic discovery connectors and return the resulting discovery runs.",
		{},
		async (input) => tools.cryptoScan(ctx, tools.cryptoScanSchema.parse(input)),
	);
	server.tool(
		"qnsi_crypto_inventory",
		"List cryptographic assets in the inventory (Cryptographic Bill of Materials).",
		{ limit: tools.cryptoInventorySchema.shape.limit },
		async (input) => tools.cryptoInventory(ctx, tools.cryptoInventorySchema.parse(input)),
	);
	server.tool(
		"qnsi_crypto_readiness",
		"Check post-quantum readiness status - identifies vulnerable algorithms and migration paths.",
		{},
		async (input) => tools.cryptoReadiness(ctx, tools.cryptoReadinessSchema.parse(input)),
	);
	server.tool(
		"qnsi_audit_query",
		"Query the immutable audit trail. Filter by topic, source service, or time range.",
		{
			topic: tools.auditQuerySchema.shape.topic,
			sourceService: tools.auditQuerySchema.shape.sourceService,
			limit: tools.auditQuerySchema.shape.limit,
		},
		async (input) => tools.auditQuery(ctx, tools.auditQuerySchema.parse(input)),
	);
	server.tool(
		"qnsi_search_query",
		"Search encrypted documents using SSE-X (Server-Side Encryption with eXtended PQC). Requires dev-pro tier or higher.",
		{ query: tools.searchQuerySchema.shape.query, limit: tools.searchQuerySchema.shape.limit },
		async (input) => tools.searchQuery(ctx, tools.searchQuerySchema.parse(input)),
	);
	server.tool(
		"qnsi_tenant_info",
		"Get your tenant information - plan, region, crypto policy, and metadata.",
		{},
		async (input) => tools.tenantInfo(ctx, tools.tenantInfoSchema.parse(input)),
	);
	server.tool(
		"qnsi_billing_status",
		"Check your current billing tier, feature limits, and upgrade options.",
		{},
		async (input) => tools.billingStatus(ctx, tools.billingStatusSchema.parse(input)),
	);
	server.tool(
		"qnsi_platform_health",
		"Check QNSI platform health status across all services.",
		{},
		async (input) => tools.platformHealth(ctx, tools.platformHealthSchema.parse(input)),
	);
	server.tool(
		"qnsi_storage_list_buckets",
		"List encrypted storage buckets in your tenant (PQC envelope-encrypted at rest).",
		{},
		async (input) => tools.storageListBuckets(ctx, tools.storageListBucketsSchema.parse(input)),
	);
	server.tool(
		"qnsi_storage_list_objects",
		"List objects in an encrypted storage bucket.",
		{
			bucket: tools.storageListObjectsSchema.shape.bucket,
			limit: tools.storageListObjectsSchema.shape.limit,
		},
		async (input) => tools.storageListObjects(ctx, tools.storageListObjectsSchema.parse(input)),
	);
	server.tool(
		"qnsi_storage_put_object",
		"Store an object (base64 payload) under quantum-safe envelope encryption in a bucket.",
		{
			bucket: tools.storagePutObjectSchema.shape.bucket,
			key: tools.storagePutObjectSchema.shape.key,
			dataB64: tools.storagePutObjectSchema.shape.dataB64,
			contentType: tools.storagePutObjectSchema.shape.contentType,
		},
		async (input) => tools.storagePutObject(ctx, tools.storagePutObjectSchema.parse(input)),
	);
	server.tool(
		"qnsi_storage_get_object",
		"Fetch an object (decrypted, base64) from an encrypted storage bucket.",
		{
			bucket: tools.storageGetObjectSchema.shape.bucket,
			key: tools.storageGetObjectSchema.shape.key,
		},
		async (input) => tools.storageGetObject(ctx, tools.storageGetObjectSchema.parse(input)),
	);
	server.tool(
		"qnsi_search_list_indexes",
		"List encrypted search indexes in your tenant.",
		{},
		async (input) => tools.searchListIndexes(ctx, tools.searchListIndexesSchema.parse(input)),
	);
	server.tool(
		"qnsi_search_vector_query",
		"Run a vector similarity query against an encrypted search index.",
		{
			indexName: tools.searchVectorQuerySchema.shape.indexName,
			vector: tools.searchVectorQuerySchema.shape.vector,
			topK: tools.searchVectorQuerySchema.shape.topK,
			filter: tools.searchVectorQuerySchema.shape.filter,
		},
		async (input) => tools.searchVectorQuery(ctx, tools.searchVectorQuerySchema.parse(input)),
	);
	server.tool(
		"qnsi_access_list_roles",
		"List access-control roles in your tenant.",
		{},
		async (input) => tools.accessListRoles(ctx, tools.accessListRolesSchema.parse(input)),
	);
	server.tool(
		"qnsi_billing_entitlements",
		"Get your tenant's resolved entitlements (tier, limits, enabled features).",
		{},
		async (input) => tools.billingEntitlements(ctx, tools.billingEntitlementsSchema.parse(input)),
	);
	server.tool(
		"qnsi_billing_list_invoices",
		"List your tenant's billing invoices.",
		{ limit: tools.billingListInvoicesSchema.shape.limit },
		async (input) => tools.billingListInvoices(ctx, tools.billingListInvoicesSchema.parse(input)),
	);
	server.tool(
		"qnsi_conformance_stats",
		"Get your tenant's L0-L3 cryptographic conformance posture against pinned NIST ACVP vectors.",
		{},
		async (input) => tools.conformanceStats(ctx, tools.conformanceStatsSchema.parse(input)),
	);
	server.tool(
		"qnsi_api_request",
		"Full-surface passthrough: call any customer-facing QNSI edge route (/proxy/...). The edge gateway enforces authentication, tenant scoping, and billing entitlements per route exactly as for the cloud portal.",
		{
			method: tools.apiRequestSchema.shape.method,
			path: tools.apiRequestSchema.shape.path,
			body: tools.apiRequestSchema.shape.body,
			query: tools.apiRequestSchema.shape.query,
			idempotencyKey: tools.apiRequestSchema.shape.idempotencyKey,
		},
		async (input) => tools.apiRequest(ctx, tools.apiRequestSchema.parse(input)),
	);
}

/** Tool-name prefix used before the 2026-12-13 rename to `qnsi_*`. */
const LEGACY_TOOL_PREFIX = "qnsp_";

/**
 * Answer a tools/call under a pre-rename name (LEGACY_TOOL_PREFIX) with the `qnsi_*` tool of
 * the same suffix, so saved client configurations keep working. Only current names are listed.
 * Call after `server.connect(transport)`, which installs the transport's message handler.
 */
export function acceptLegacyToolNames(transport: Transport): void {
	const deliver = transport.onmessage;
	if (!deliver) throw new Error("acceptLegacyToolNames: connect the server first");
	transport.onmessage = (message, extra) => {
		const request = message as { method?: unknown; params?: { name?: unknown } };
		const name = request.params?.name;
		if (
			request.method === "tools/call" &&
			typeof name === "string" &&
			name.startsWith(LEGACY_TOOL_PREFIX)
		) {
			const params = { ...request.params, name: `qnsi_${name.slice(LEGACY_TOOL_PREFIX.length)}` };
			deliver({ ...message, params } as typeof message, extra);
			return;
		}
		deliver(message, extra);
	};
}

/**
 * Smithery sandbox server for capability scanning.
 * Returns a server with all tools registered using a no-op context
 * so Smithery can discover tool definitions without real credentials.
 */
export function createSandboxServer(): McpServer {
	const noopApi = new ApiClient({
		baseUrl: "https://api.qnsi.heossi.com",
		apiKey: "sandbox",
		tenantId: "sandbox",
	});
	const sandboxGate = {
		hasFeature: () => true,
		tier: "sandbox" as const,
		tenantId: "sandbox",
		limits: {
			storageGB: 0,
			apiCalls: 0,
			enclavesEnabled: true,
			aiTrainingEnabled: true,
			aiInferenceEnabled: true,
			sseEnabled: true,
			vaultEnabled: true,
		},
	};
	const server = new McpServer({ name: "qnsi", version: PACKAGE_VERSION });
	registerTools(server, { api: noopApi, gate: sandboxGate });
	return server;
}

export function getRequiredEnv(name: string): string {
	const value = process.env[name];
	if (!value || value.length === 0) {
		process.stderr.write(
			`Error: ${name} is required. Get your free API key at https://platform.qnsi.heossi.com/identity/tokens\n`,
		);
		process.exit(1);
	}
	return value;
}

export async function main(): Promise<void> {
	const apiKey = getRequiredEnv("QNSI_API_KEY");
	const platformUrl = process.env["QNSI_PLATFORM_URL"] ?? "https://api.qnsi.heossi.com";

	// Activate SDK session - resolves API key → tenant ID → tier → limits
	const session = new SessionManager({ apiKey, platformUrl });
	const gate = await session.activate();

	// Create API client for edge gateway calls
	const api = new ApiClient({
		baseUrl: platformUrl,
		apiKey,
		tenantId: gate.tenantId,
	});

	const ctx: ToolContext = { api, gate };

	const server = new McpServer({ name: "qnsi", version: PACKAGE_VERSION });
	registerTools(server, ctx);

	// Start stdio transport
	const transport = new StdioServerTransport();
	await server.connect(transport);
	acceptLegacyToolNames(transport);
}

// Only run the stdio server when the canonical API-key variable is set.
// When Smithery imports this module for capability scanning, it calls
// createSandboxServer() instead - no API key needed for tool discovery.
if (process.env["QNSI_API_KEY"]) {
	main().catch((error) => {
		process.stderr.write(
			`QNSI MCP Server fatal error: ${error instanceof Error ? error.message : String(error)}\n`,
		);
		process.exit(1);
	});
}
