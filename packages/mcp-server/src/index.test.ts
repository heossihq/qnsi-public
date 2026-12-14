import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The version the package will publish as; the server must report exactly this.
const PUBLISHED_VERSION = (
	JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
		version: string;
	}
).version;

interface Registration {
	readonly name: string;
	readonly handler: (input: unknown) => Promise<unknown>;
}

const mocks = vi.hoisted(() => ({
	apiConfigs: [] as unknown[],
	apiGet: vi.fn((_path: string) => Promise.resolve({ data: { ok: true } })),
	apiPost: vi.fn((_path: string, _body?: unknown) => Promise.resolve({ data: { ok: true } })),
	connect: vi.fn((_transport: unknown) => Promise.resolve()),
	registrations: [] as Registration[],
	serverMetadata: [] as unknown[],
	sessionActivate: vi.fn(() =>
		Promise.resolve({
			hasFeature: () => true,
			tier: "business",
			tenantId: "00000000-0000-4000-8000-000000000001",
			limits: {
				storageGB: 100,
				apiCalls: 10_000,
				enclavesEnabled: true,
				aiTrainingEnabled: true,
				aiInferenceEnabled: true,
				sseEnabled: true,
				vaultEnabled: true,
			},
		}),
	),
	sessionConfigs: [] as unknown[],
	transportCount: 0,
}));

vi.mock("@modelcontextprotocol/sdk/server/mcp.js", () => ({
	McpServer: class {
		constructor(metadata: unknown) {
			mocks.serverMetadata.push(metadata);
		}

		tool(name: string, _description: string, _schema: unknown, handler: Registration["handler"]) {
			mocks.registrations.push({ name, handler });
		}

		connect(transport: { onmessage?: unknown }) {
			// The real SDK installs the transport's message handler on connect.
			transport.onmessage = () => undefined;
			return mocks.connect(transport);
		}
	},
}));

vi.mock("@modelcontextprotocol/sdk/server/stdio.js", () => ({
	StdioServerTransport: class {
		constructor() {
			mocks.transportCount += 1;
		}
	},
}));

vi.mock("./api-client.js", () => ({
	ApiClient: class {
		constructor(config: unknown) {
			mocks.apiConfigs.push(config);
		}

		get(path: string) {
			return mocks.apiGet(path);
		}

		post(path: string, body?: unknown) {
			return mocks.apiPost(path, body);
		}

		put(path: string, body?: unknown) {
			return mocks.apiPost(path, body);
		}
	},
}));

vi.mock("./session.js", () => ({
	SessionManager: class {
		constructor(config: unknown) {
			mocks.sessionConfigs.push(config);
		}

		activate() {
			return mocks.sessionActivate();
		}
	},
}));

const originalApiKey = process.env["QNSI_API_KEY"];
const originalPlatformUrl = process.env["QNSI_PLATFORM_URL"];

function restoreEnvironment(): void {
	if (originalApiKey === undefined) delete process.env["QNSI_API_KEY"];
	else process.env["QNSI_API_KEY"] = originalApiKey;
	if (originalPlatformUrl === undefined) delete process.env["QNSI_PLATFORM_URL"];
	else process.env["QNSI_PLATFORM_URL"] = originalPlatformUrl;
}

describe("MCP server entrypoint", () => {
	beforeEach(() => {
		vi.resetModules();
		vi.restoreAllMocks();
		vi.doUnmock("node:module");
		delete process.env["QNSI_API_KEY"];
		delete process.env["QNSI_PLATFORM_URL"];
		mocks.apiConfigs.length = 0;
		mocks.registrations.length = 0;
		mocks.serverMetadata.length = 0;
		mocks.sessionConfigs.length = 0;
		mocks.transportCount = 0;
		mocks.apiGet.mockClear();
		mocks.apiPost.mockClear();
		mocks.connect.mockClear();
		mocks.sessionActivate.mockClear();
	});

	afterEach(() => {
		restoreEnvironment();
	});

	it("creates a credential-free sandbox and registers every tool", async () => {
		const { createSandboxServer, PACKAGE_VERSION } = await import("./index.js");

		const server = createSandboxServer();

		expect(server).toBeDefined();
		expect(PACKAGE_VERSION).toBe(PUBLISHED_VERSION);
		expect(mocks.serverMetadata).toContainEqual({ name: "qnsi", version: PUBLISHED_VERSION });
		expect(mocks.apiConfigs).toContainEqual({
			baseUrl: "https://api.qnsi.heossi.com",
			apiKey: "sandbox",
			tenantId: "sandbox",
		});
		expect(mocks.registrations).toHaveLength(30);
		expect(new Set(mocks.registrations.map(({ name }) => name)).size).toBe(30);
	});

	it("executes all registered tool adapters through parsed public inputs", async () => {
		const { createSandboxServer } = await import("./index.js");
		createSandboxServer();
		const inputByName: Record<string, unknown> = {
			qnsi_kms_generate_key: { algorithm: "ml-dsa-65" },
			qnsi_kms_list_keys: {},
			qnsi_kms_get_key: { keyId: "key-id" },
			qnsi_kms_rotate_key: { keyId: "key-id" },
			qnsi_kms_hspk_seal: { connectionId: "connection", keyId: "hsm-key" },
			qnsi_kms_hspk_sign: {
				connectionId: "connection",
				keyId: "hsm-key",
				sealedKey: { algorithm: "ml-dsa-65" },
				message: "message",
			},
			qnsi_vault_create_secret: { name: "name", value: "value" },
			qnsi_vault_get_secret: { secretId: "secret" },
			qnsi_vault_list_secrets: {},
			qnsi_crypto_scan: {},
			qnsi_crypto_inventory: {},
			qnsi_crypto_readiness: {},
			qnsi_audit_query: {},
			qnsi_search_query: { query: "query" },
			qnsi_search_vector_query: { indexName: "idx", vector: [0.1, 0.2], topK: 5 },
			qnsi_search_list_indexes: {},
			qnsi_storage_list_buckets: {},
			qnsi_storage_list_objects: { bucket: "bucket" },
			qnsi_storage_put_object: { bucket: "bucket", key: "key", dataB64: "AA==" },
			qnsi_storage_get_object: { bucket: "bucket", key: "key" },
			qnsi_access_list_roles: {},
			qnsi_billing_entitlements: {},
			qnsi_billing_list_invoices: {},
			qnsi_conformance_stats: {},
			qnsi_api_request: { method: "GET", path: "/proxy/kms/v1/keys" },
			qnsi_list_operations: { service: "kms-service", search: "sign", limit: 5 },
			qnsi_call_operation: { operationId: "kms-service.getKeys" },
			qnsi_tenant_info: {},
			qnsi_billing_status: {},
			qnsi_platform_health: {},
		};

		for (const registration of mocks.registrations) {
			await expect(registration.handler(inputByName[registration.name])).resolves.toBeDefined();
		}
	});

	it("validates required environment values without logging secrets", async () => {
		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
		const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
		const { getRequiredEnv } = await import("./index.js");

		process.env["PRESENT"] = "value";
		expect(getRequiredEnv("PRESENT")).toBe("value");
		delete process.env["MISSING"];
		expect(getRequiredEnv("MISSING")).toBeUndefined();
		expect(stderr).toHaveBeenCalledWith(expect.stringContaining("MISSING is required"));
		expect(exit).toHaveBeenCalledWith(1);
		delete process.env["PRESENT"];
	});

	it("starts an activated stdio server with the default platform URL", async () => {
		const { main } = await import("./index.js");
		process.env["QNSI_API_KEY"] = "secret";

		await main();

		expect(mocks.sessionConfigs).toEqual([
			{ apiKey: "secret", platformUrl: "https://api.qnsi.heossi.com" },
		]);
		expect(mocks.apiConfigs).toEqual([
			{
				baseUrl: "https://api.qnsi.heossi.com",
				apiKey: "secret",
				tenantId: "00000000-0000-4000-8000-000000000001",
			},
		]);
		expect(mocks.registrations).toHaveLength(30);
		expect(mocks.transportCount).toBe(1);
		expect(mocks.connect).toHaveBeenCalledOnce();
	});

	it("uses an explicitly configured platform URL", async () => {
		const { main } = await import("./index.js");
		process.env["QNSI_API_KEY"] = "secret";
		process.env["QNSI_PLATFORM_URL"] = "https://platform.example";

		await main();

		expect(mocks.sessionConfigs).toContainEqual({
			apiKey: "secret",
			platformUrl: "https://platform.example",
		});
	});

	it("auto-starts when credentials are present", async () => {
		process.env["QNSI_API_KEY"] = "secret";

		await import("./index.js");
		await vi.waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce());
	});

	it.each([
		[new Error("activation failed"), "activation failed"],
		["unstructured failure", "unstructured failure"],
	])("reports auto-start failures without exposing credentials", async (failure, message) => {
		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
		const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
		mocks.sessionActivate.mockRejectedValueOnce(failure);
		process.env["QNSI_API_KEY"] = "secret";

		await import("./index.js");
		await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));

		expect(stderr).toHaveBeenCalledWith(`QNSI MCP Server fatal error: ${message}\n`);
		expect(stderr.mock.calls.flat().join("")).not.toContain("secret");
	});

	it("uses the unknown version when package metadata omits it", async () => {
		vi.doMock("node:module", () => ({ createRequire: () => () => ({}) }));

		const { PACKAGE_VERSION } = await import("./index.js");

		expect(PACKAGE_VERSION).toBe("0.0.0+unknown");
	});

	it("uses the unknown version when package metadata cannot be loaded", async () => {
		vi.doMock("node:module", () => ({
			createRequire: () => () => {
				throw new Error("unreadable");
			},
		}));

		const { PACKAGE_VERSION } = await import("./index.js");

		expect(PACKAGE_VERSION).toBe("0.0.0+unknown");
	});
});
