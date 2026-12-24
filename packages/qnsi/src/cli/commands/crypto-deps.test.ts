import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CliConfig } from "../config.js";

const image = vi.hoisted(() => ({ inventoryImage: vi.fn() }));
vi.mock("../../code-scan/index.js", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../code-scan/index.js")>()),
	inventoryImage: image.inventoryImage,
}));

import { DEPS_UPLOAD_CHUNK, registerCryptoScanCommands } from "./crypto-scan.js";
import { createMockResponse, mockConfig, setupTestEnvironment } from "./test-utils.js";

const keyConfig: CliConfig = {
	...mockConfig,
	apiKey: "qnsi_test_key",
	serviceId: null,
	tenantId: "11111111-1111-4111-8111-111111111111",
	edgeGatewayUrl: "https://edge.test/",
};

let env: ReturnType<typeof setupTestEnvironment>;
let root: string;
let out: string[];
let err: string[];
beforeEach(() => {
	env = setupTestEnvironment();
	root = mkdtempSync(join(tmpdir(), "qnsi-deps-cli-"));
	out = [];
	err = [];
	vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
		out.push(args.map(String).join(" "));
	});
	vi.spyOn(console, "table").mockImplementation((rows: unknown) => {
		out.push(JSON.stringify(rows));
	});
	vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
		err.push(args.map(String).join(" "));
	});
});
afterEach(() => {
	env.cleanup();
	rmSync(root, { recursive: true, force: true });
	vi.restoreAllMocks();
});

async function run(args: string[], config: CliConfig = keyConfig, command = "deps"): Promise<void> {
	const program = new Command();
	program.exitOverride();
	registerCryptoScanCommands(program, config);
	try {
		await program.parseAsync(["node", "qnsi", "crypto", command, ...args]);
	} catch {
		// process.exit is mocked
	}
}

const lock = (names: string[]) =>
	JSON.stringify({
		lockfileVersion: 3,
		packages: Object.fromEntries(
			names.map((name) => [`node_modules/${name}`, { version: "1.0.0" }]),
		),
	});

describe("qnsi crypto deps", () => {
	it("lists lockfiles and prints the SBOM", async () => {
		writeFileSync(join(root, "package-lock.json"), lock(["jose", "node-forge"]));
		await run([root]);
		expect(out.join("\n")).toContain("package-lock.json");
		expect(out.join("\n")).toContain("2 distinct packages in 1 lockfiles");
		out = [];
		await run([root, "--format", "sbom"]);
		const sbom = JSON.parse(out.join("\n")) as {
			components: { purl: string }[];
			serialNumber: string;
		};
		expect(sbom.components.map((c) => c.purl)).toEqual([
			"pkg:npm/jose@1.0.0",
			"pkg:npm/node-forge@1.0.0",
		]);
		expect(sbom.serialNumber).toMatch(/^urn:uuid:/);
		expect(env.mockFetch).not.toHaveBeenCalled();
		const cwd = process.cwd();
		process.chdir(root);
		try {
			out = [];
			await run([]);
			expect(out.join("\n")).toContain("2 distinct packages in 1 lockfiles");
		} finally {
			process.chdir(cwd);
		}
	});

	it("uploads in chunks that share the repository's serial number", async () => {
		const names = Array.from({ length: DEPS_UPLOAD_CHUNK + 1 }, (_, i) => `pkg-${i}`);
		writeFileSync(join(root, "package-lock.json"), lock(names));
		env.mockFetch
			.mockResolvedValueOnce(createMockResponse({ summary: { total: 2 } }, 201))
			.mockResolvedValueOnce(createMockResponse({ summary: {} }, 201));
		await run([root, "--upload", "--repo-id", "github.com/acme/app"]);
		expect(env.mockFetch).toHaveBeenCalledTimes(2);
		const [url, init] = env.mockFetch.mock.calls[0] as [string, RequestInit];
		expect(url).toBe("https://edge.test/proxy/crypto/v1/assets/import/sbom");
		expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer qnsi_test_key");
		const first = JSON.parse(String(init.body)).document;
		const second = JSON.parse(
			String((env.mockFetch.mock.calls[1] as [string, RequestInit])[1].body),
		).document;
		expect(first.components).toHaveLength(DEPS_UPLOAD_CHUNK);
		expect(second.components).toHaveLength(1);
		expect(second.serialNumber).toBe(first.serialNumber);
		expect(out.join("\n")).toContain("Imported 2 cryptographic libraries");
		expect(env.mockExit).not.toHaveBeenCalledWith(1);
	});

	it("sends one empty document for a repository with no lockfiles", async () => {
		env.mockFetch.mockResolvedValueOnce(createMockResponse({ summary: { total: 0 } }, 201));
		await run([root, "--upload", "--repo-id", "r"]);
		expect(env.mockFetch).toHaveBeenCalledTimes(1);
		expect(out.join("\n")).toContain("Imported 0 cryptographic libraries");
	});

	it("refuses bad options, missing credentials, scan errors and service refusals", async () => {
		await run([root, "--format", "xml"]);
		expect(err.join("\n")).toContain("--format must be table or sbom");
		await run([root, "--upload"]);
		expect(err.join("\n")).toContain("--upload requires --repo-id");
		await run([root, "--upload", "--repo-id", "r"], {
			...keyConfig,
			apiKey: null,
			serviceId: null,
		});
		expect(err.join("\n")).toContain("--upload requires QNSI_API_KEY");
		writeFileSync(join(root, "yarn.lock"), "x");
		writeFileSync(join(root, "packages.lock.json"), "{");
		await run([root, "--exclude", "a, b"]);
		expect(err.join("\n")).toContain(
			"Dependency scan failed: packages.lock.json could not be parsed",
		);
		rmSync(join(root, "packages.lock.json"));
		env.mockFetch.mockResolvedValueOnce(
			createMockResponse({ message: "Not a CycloneDX SBOM" }, 400),
		);
		await run([root, "--upload", "--repo-id", "r"]);
		expect(err.join("\n")).toContain("Upload failed: 400 Not a CycloneDX SBOM");
		env.mockFetch.mockResolvedValueOnce(new Response("not json", { status: 502 }));
		await run([root, "--upload", "--repo-id", "r"]);
		expect(err.join("\n")).toContain("Upload failed: 502");
		expect(env.mockExit).toHaveBeenCalledWith(1);
	});
});

describe("qnsi crypto image", () => {
	const inventory = {
		reference: { registry: "ghcr.io", repository: "org/app", reference: "1.0" },
		manifestDigest: "sha256:abc",
		osId: "debian",
		packages: [{ type: "deb", namespace: "debian", name: "libssl3", version: "3.0.15" }],
		dependencies: [],
		unreadDatabase: null,
	};
	const image_ = (args: string[], config: CliConfig = keyConfig) => run(args, config, "image");
	beforeEach(() => {
		image.inventoryImage.mockReset();
		delete process.env["QNSI_REGISTRY_USERNAME"];
		delete process.env["QNSI_REGISTRY_PASSWORD"];
	});

	it("summarises the image, prints its SBOM and passes registry credentials", async () => {
		image.inventoryImage.mockResolvedValue(inventory);
		await image_(["ghcr.io/org/app:1.0"]);
		expect(out.join("\n")).toContain("ghcr.io/org/app:1.0");
		expect(image.inventoryImage).toHaveBeenCalledWith("ghcr.io/org/app:1.0", {
			platform: "linux/amd64",
			credentials: null,
		});
		process.env["QNSI_REGISTRY_USERNAME"] = "u";
		process.env["QNSI_REGISTRY_PASSWORD"] = "p";
		image.inventoryImage.mockResolvedValue({
			...inventory,
			osId: null,
			unreadDatabase: "var/lib/rpm/Packages.db",
		});
		out = [];
		await image_(["ghcr.io/org/app:1.0", "--format", "sbom", "--platform", "linux/arm64"]);
		expect(JSON.parse(out.join("\n")).components[0].purl).toBe("pkg:deb/debian/libssl3@3.0.15");
		expect(image.inventoryImage).toHaveBeenLastCalledWith("ghcr.io/org/app:1.0", {
			platform: "linux/arm64",
			credentials: { username: "u", password: "p" },
		});
		expect(err.join("\n")).toContain(
			"var/lib/rpm/Packages.db is a SUSE package database, which is not read",
		);
		image.inventoryImage.mockResolvedValue({ ...inventory, osId: null });
		out = [];
		await image_(["ghcr.io/org/app:1.0"]);
		expect(out.join("\n")).toContain("unknown");
	});

	it("uploads the image SBOM and reports failures", async () => {
		image.inventoryImage.mockResolvedValue(inventory);
		env.mockFetch.mockResolvedValueOnce(createMockResponse({ summary: { total: 1 } }, 201));
		await image_(["ghcr.io/org/app:1.0", "--upload"]);
		expect(out.join("\n")).toContain("Imported 1 cryptographic libraries from the image");
		env.mockFetch.mockResolvedValueOnce(createMockResponse({ message: "no" }, 403));
		await image_(["ghcr.io/org/app:1.0", "--upload"]);
		expect(err.join("\n")).toContain("Upload failed: 403 no");
		await image_(["x", "--format", "cbom"]);
		expect(err.join("\n")).toContain("--format must be table or sbom");
		image.inventoryImage.mockRejectedValue(new Error("ghcr.io answered 404 for manifests/1.0"));
		await image_(["ghcr.io/org/app:1.0"]);
		expect(err.join("\n")).toContain("Image scan failed: ghcr.io answered 404 for manifests/1.0");
		expect(env.mockExit).toHaveBeenCalledWith(1);
	});
});
