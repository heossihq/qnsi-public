import { readFileSync } from "node:fs";
import {
	resolveManifestExternalPath,
	SDK_SURFACE_OWNERS,
	SERVICE_PROXY_DESCRIPTORS,
} from "@heossihq/qnsi-enforcement-contract/service-proxy-descriptors";
import { describe, expect, it, vi } from "vitest";
import * as generatedClients from "./index.js";
import { QNSI_OPERATIONS } from "./operations.js";

interface InternalCall {
	method: string;
	path: string;
	body?: unknown;
	opts?: unknown;
}

type SurfaceClient = Record<string, (...args: unknown[]) => Promise<unknown>>;
type SurfaceClientConstructor = new (internal: {
	request(method: string, path: string, body?: unknown, opts?: unknown): Promise<unknown>;
}) => object;

describe("generated customer surface clients", () => {
	it("exposes pagination and idempotency options without changing path segments", async () => {
		const request = vi.fn(async () => ({ items: [] }));
		const kms = new generatedClients.KmsSurfaceClient({ request });
		const options = { query: { limit: 25, cursor: "next & page" }, idempotencyKey: "req-123" };
		await kms.getKeys(options);
		expect(request).toHaveBeenLastCalledWith("GET", "/proxy/kms/v1/keys", undefined, options);
		await kms.getKeysKeyId("key/?# &%", options);
		expect(request).toHaveBeenLastCalledWith(
			"GET",
			"/proxy/kms/v1/keys/key%2F%3F%23%20%26%25",
			undefined,
			options,
		);
		const body = { algorithm: "ml-dsa-65", keyId: "test-key", keyType: "data" };
		await kms.postKeys(body, options);
		expect(request).toHaveBeenLastCalledWith("POST", "/proxy/kms/v1/keys", body, options);
		await kms.deleteKeysKeyId("key/?# &%", options);
		expect(request).toHaveBeenLastCalledWith(
			"DELETE",
			"/proxy/kms/v1/keys/key%2F%3F%23%20%26%25",
			undefined,
			options,
		);
	});

	it("publishes customer routes only: every operation's manifest audience is customer", () => {
		const audiences = new Map<string, string>();
		for (const descriptor of SERVICE_PROXY_DESCRIPTORS) {
			if (descriptor.manifestDirectory === null) continue;
			const manifest = JSON.parse(
				readFileSync(
					new URL(
						`../../../../services/${descriptor.manifestDirectory}/service.manifest.json`,
						import.meta.url,
					),
					"utf8",
				),
			) as { serviceName: string; routes: { method: string; path: string; audience: string }[] };
			// A service in SDK_SURFACE_OWNERS (pki-service) is published under its owner's surface.
			const surface = SDK_SURFACE_OWNERS[manifest.serviceName] ?? manifest.serviceName;
			for (const route of manifest.routes)
				audiences.set(`${surface} ${route.method} ${route.path}`, route.audience);
		}
		for (const operation of QNSI_OPERATIONS)
			expect(
				audiences.get(`${operation.service} ${operation.method} ${operation.manifestPath}`),
				operation.id,
			).toBe("customer");
		// The four operator-only methods once shipped as @internal are no longer published at all.
		const ids = new Set(QNSI_OPERATIONS.map((operation) => operation.id));
		for (const removed of [
			"kms-service.deleteInternalTenantTenantId",
			"kms-service.postCaSigningKeysRebind",
			"kms-service.postDesignatedGrantsEnrollments",
			"kms-service.postDesignatedGrantsKeys",
		])
			expect(ids.has(removed), removed).toBe(false);
	});

	it("delegates every generated route through its declared edge method and path", async () => {
		let executedMethods = 0;
		const manifestRoutes = SERVICE_PROXY_DESCRIPTORS.filter(
			(descriptor) => descriptor.manifestDirectory !== null,
		).flatMap((descriptor) => {
			const manifest = JSON.parse(
				readFileSync(
					new URL(
						`../../../../services/${descriptor.manifestDirectory}/service.manifest.json`,
						import.meta.url,
					),
					"utf8",
				),
			) as { routes: Array<{ method: string; path: string }> };
			return manifest.routes.map((route) => {
				let index = 0;
				return `${route.method} ${resolveManifestExternalPath(descriptor, route.path).replace(/:[A-Za-z0-9_]+/g, () => encodeURIComponent(`segment-${index++}/?#`))}`;
			});
		});

		for (const [clientName, Client] of Object.entries(generatedClients).filter(([name]) =>
			name.endsWith("SurfaceClient"),
		) as unknown as Array<[string, SurfaceClientConstructor]>) {
			const request = vi.fn(
				async (method: string, path: string, body?: unknown, opts?: unknown) => ({
					method,
					path,
					body,
					opts,
				}),
			);
			const client = new Client({ request }) as SurfaceClient;
			const methods = Object.getOwnPropertyNames(Client.prototype).filter(
				(name) => name !== "constructor",
			);
			expect(methods.length, clientName).toBeGreaterThan(0);

			for (const methodName of methods) {
				request.mockClear();
				const routeMethod = client[methodName];
				if (!routeMethod) throw new Error(`${clientName}.${methodName} is not callable`);
				const verb = methodName.match(/^(get|post|put|patch|delete)/i)?.[1]?.toUpperCase();
				const hasBody = verb !== "GET" && verb !== "DELETE";
				const paramCount = routeMethod.length - (hasBody ? 2 : 1);
				const params = Array.from({ length: paramCount }, (_, index) => `segment-${index}/?#`);
				const body = { tenantId: "tenant", payload: "request" };
				const opts = { query: { limit: 10, cursor: "next & page" }, idempotencyKey: "req-1" };
				const args = [...params, ...(hasBody ? [body] : []), opts];
				const result = (await routeMethod.apply(client, args)) as InternalCall;

				expect(verb, `${clientName}.${methodName}`).toBeDefined();
				expect(request, `${clientName}.${methodName}`).toHaveBeenCalledOnce();
				expect(result.method, `${clientName}.${methodName}`).toBe(verb);
				expect(result.path, `${clientName}.${methodName}`).toMatch(/^\/proxy\/[a-z-]+\//);
				expect(result.path, `${clientName}.${methodName}`).not.toContain("undefined");
				expect(manifestRoutes, `${clientName}.${methodName}`).toContain(
					`${result.method} ${result.path}`,
				);
				expect(result.body).toEqual(hasBody ? body : undefined);
				expect(result.opts).toBe(opts);
				for (let index = 0; index < paramCount; index += 1) {
					expect(result.path, `${clientName}.${methodName} argument ${index}`).toContain(
						encodeURIComponent(`segment-${index}/?#`),
					);
				}
				executedMethods += 1;
			}
		}

		expect(executedMethods).toBeGreaterThan(800);
		expect(QNSI_OPERATIONS).toHaveLength(executedMethods);
		expect(new Set(QNSI_OPERATIONS.map((operation) => operation.id)).size).toBe(executedMethods);
		for (const operation of QNSI_OPERATIONS) {
			let index = 0;
			const path = operation.path.replace(/:[A-Za-z0-9_]+/g, () =>
				encodeURIComponent(`segment-${index++}/?#`),
			);
			expect(manifestRoutes).toContain(`${operation.method} ${path}`);
			expect(operation.pathParameters).toEqual(
				[...operation.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((match) => match[1]),
			);
		}
	});
});
