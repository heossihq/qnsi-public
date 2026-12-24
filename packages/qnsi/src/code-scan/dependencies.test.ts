import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	dependencyPurl,
	dependencySbom,
	lockfileParser,
	MAX_LOCKFILE_BYTES,
	repositorySerialNumber,
	scanDependencies,
} from "./dependencies.js";

const parse = (file: string, text: string) => {
	const parser = lockfileParser(file);
	if (!parser) throw new Error(`no parser for ${file}`);
	return parser(text).map(({ name, version }) => `${name}@${version}`);
};

describe("lockfile parsers", () => {
	it("reads npm package-lock v2/v3 packages and v1 nested dependencies", () => {
		const v3 = JSON.stringify({
			lockfileVersion: 3,
			packages: {
				"": { name: "app" },
				"node_modules/jose": { version: "5.9.6" },
				"node_modules/a/node_modules/@noble/hashes": { version: "1.5.0" },
				"node_modules/local": { link: true },
				"node_modules/odd": {},
			},
		});
		expect(parse("package-lock.json", v3)).toEqual([
			"jose@5.9.6",
			"@noble/hashes@1.5.0",
			"odd@null",
		]);
		const v1 = JSON.stringify({
			lockfileVersion: 1,
			dependencies: {
				"node-forge": { version: "1.3.1", dependencies: { "crypto-js": { version: "4.2.0" } } },
				bare: {},
			},
		});
		expect(parse("npm-shrinkwrap.json", v1)).toEqual([
			"node-forge@1.3.1",
			"crypto-js@4.2.0",
			"bare@null",
		]);
		expect(parse("package-lock.json", "{}")).toEqual([]);
	});

	it("reads pnpm-lock v5, v6 and v9 package keys", () => {
		const lock = [
			"lockfileVersion: '9.0'",
			"importers:",
			"  .:",
			"    dependencies: {}",
			"packages:",
			"  /node-forge/1.3.1:",
			"    resolution: {integrity: sha512-x}",
			"  /@noble/curves/1.4.0:",
			"  /jose@5.9.6:",
			"  '@noble/hashes@1.5.0':",
			"  libsodium-wrappers@0.7.15(typescript@5.0.0):",
			"  nameonly:",
			"snapshots:",
			"  crypto-js@4.2.0:",
		].join("\n");
		expect(parse("pnpm-lock.yaml", lock)).toEqual([
			"node-forge@1.3.1",
			"@noble/curves@1.4.0",
			"jose@5.9.6",
			"@noble/hashes@1.5.0",
			"libsodium-wrappers@0.7.15",
		]);
	});

	it("reads yarn classic and Berry entries, skipping workspaces", () => {
		const lock = [
			"# yarn lockfile v1",
			"",
			'"@noble/hashes@^1.4.0", "@noble/hashes@^1.5.0":',
			'  version "1.5.0"',
			"jose@^5.0.0:",
			'  version "5.9.6"',
			'"app@workspace:.":',
			"  version: 0.0.0-use.local",
			'"tweetnacl@npm:^1.0.3":',
			"  version: 1.0.3",
			"noversion:",
			"  resolved x",
		].join("\n");
		expect(parse("yarn.lock", lock)).toEqual([
			"@noble/hashes@1.5.0",
			"jose@5.9.6",
			"tweetnacl@1.0.3",
		]);
	});

	it("reads TOML [[package]] blocks from Cargo.lock, poetry.lock and uv.lock", () => {
		const lock = [
			"version = 3",
			"",
			"[[package]]",
			'name = "ring"',
			'version = "0.17.8"',
			'source = "registry+https://github.com/rust-lang/crates.io-index"',
			"",
			"[metadata]",
			'name = "ignored"',
			"[[package]]",
			'name = "rustls"',
			"[[package]]",
			'version = "1.0.0"',
		].join("\n");
		expect(parse("Cargo.lock", lock)).toEqual(["ring@0.17.8", "rustls@null"]);
		expect(lockfileParser("poetry.lock")?.(lock)[0]?.ecosystem).toBe("pypi");
		expect(lockfileParser("uv.lock")?.(lock)[0]?.ecosystem).toBe("pypi");
	});

	it("reads pinned requirements and go.mod require directives", () => {
		const reqs = [
			"# comment",
			"-r base.txt",
			"cryptography==43.0.1  # pinned",
			"PyNaCl[tests] == 1.5.0 ; python_version > '3.8'",
			"requests>=2",
			"",
		].join("\n");
		expect(parse("requirements-dev.txt", reqs)).toEqual([
			"cryptography@43.0.1",
			"PyNaCl@1.5.0",
			"requests@null",
		]);
		const mod = [
			"module example.com/app",
			"go 1.23",
			"require github.com/cloudflare/circl v1.5.0",
			"require (",
			"\tgolang.org/x/crypto v0.28.0 // indirect",
			"\tnot-a-require",
			")",
			"replace x => y",
		].join("\n");
		expect(parse("go.mod", mod)).toEqual([
			"github.com/cloudflare/circl@v1.5.0",
			"golang.org/x/crypto@v0.28.0",
		]);
	});

	it("reads NuGet packages.lock.json and ignores other files", () => {
		const lock = JSON.stringify({
			version: 1,
			dependencies: {
				"net8.0": {
					"BouncyCastle.Cryptography": { type: "Direct", resolved: "2.4.0" },
					Unresolved: { type: "Transitive" },
				},
			},
		});
		expect(parse("packages.lock.json", lock)).toEqual([
			"BouncyCastle.Cryptography@2.4.0",
			"Unresolved@null",
		]);
		expect(parse("packages.lock.json", "{}")).toEqual([]);
		expect(lockfileParser("package.json")).toBeNull();
		expect(lockfileParser("requirements.in")).toBeNull();
	});
});

describe("purls and the SBOM", () => {
	it("writes purl-spec package URLs per ecosystem", () => {
		const dep = (
			ecosystem: "npm" | "pypi" | "cargo" | "golang" | "nuget",
			name: string,
			version: string | null,
		) => dependencyPurl({ ecosystem, name, version, lockfile: "x" });
		expect(dep("npm", "@noble/post-quantum", "0.2.1")).toBe("pkg:npm/%40noble/post-quantum@0.2.1");
		expect(dep("pypi", "PyNaCl_Ext.x", "1.5.0")).toBe("pkg:pypi/pynacl-ext-x@1.5.0");
		expect(dep("nuget", "BouncyCastle.Cryptography", "2.4.0")).toBe(
			"pkg:nuget/bouncycastle.cryptography@2.4.0",
		);
		expect(dep("golang", "golang.org/x/crypto", "v0.28.0")).toBe(
			"pkg:golang/golang.org/x/crypto@v0.28.0",
		);
		expect(dep("cargo", "ring", null)).toBe("pkg:cargo/ring");
	});
	it("derives a stable RFC 4122 serial number from the repository id", () => {
		const serial = repositorySerialNumber("github.com/acme/app");
		expect(serial).toMatch(
			/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
		expect(repositorySerialNumber("github.com/acme/app")).toBe(serial);
		expect(repositorySerialNumber("other")).not.toBe(serial);
	});
	it("builds a CycloneDX 1.6 SBOM with one component per distinct purl", () => {
		const sbom = dependencySbom(
			{
				lockfiles: ["a", "b"],
				dependencies: [
					{ ecosystem: "npm", name: "jose", version: "5.9.6", lockfile: "a" },
					{ ecosystem: "npm", name: "jose", version: "5.9.6", lockfile: "b" },
					{ ecosystem: "cargo", name: "ring", version: null, lockfile: "b" },
				],
			},
			{ serialNumber: "urn:uuid:x", subject: "app", toolVersion: "9.9.9" },
		);
		expect(sbom).toMatchObject({
			bomFormat: "CycloneDX",
			specVersion: "1.6",
			serialNumber: "urn:uuid:x",
			metadata: { component: { name: "app" }, tools: { components: [{ version: "9.9.9" }] } },
			components: [
				{ type: "library", name: "jose", version: "5.9.6", purl: "pkg:npm/jose@5.9.6" },
				{ type: "library", name: "ring", purl: "pkg:cargo/ring" },
			],
		});
		expect((sbom["components"] as Record<string, unknown>[])[1]).not.toHaveProperty("version");
	});
});

describe("scanDependencies", () => {
	let root: string;
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "qnsi-deps-"));
	});
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	it("walks the tree, skips build and dependency directories and never follows symlinks", async () => {
		mkdirSync(join(root, "svc", "node_modules", "x"), { recursive: true });
		mkdirSync(join(root, "custom"), { recursive: true });
		writeFileSync(join(root, "Cargo.lock"), '[[package]]\nname = "ring"\nversion = "0.17.8"\n');
		writeFileSync(join(root, "svc", "go.mod"), "require golang.org/x/crypto v0.28.0\n");
		writeFileSync(join(root, "svc", "node_modules", "x", "package-lock.json"), "{}");
		writeFileSync(join(root, "custom", "yarn.lock"), 'jose@^5:\n  version "5.9.6"\n');
		writeFileSync(join(root, "README.md"), "x");
		symlinkSync(join(root, "Cargo.lock"), join(root, "svc", "Cargo.lock"));
		const scan = await scanDependencies(root, ["custom"]);
		expect(scan.lockfiles).toEqual(["Cargo.lock", "svc/go.mod"]);
		expect(scan.dependencies).toEqual([
			{ ecosystem: "cargo", name: "ring", version: "0.17.8", lockfile: "Cargo.lock" },
			{
				ecosystem: "golang",
				name: "golang.org/x/crypto",
				version: "v0.28.0",
				lockfile: "svc/go.mod",
			},
		]);
		expect((await scanDependencies(root)).lockfiles).toContain("custom/yarn.lock");
	});

	it("names the lockfile it cannot parse or that is too large", async () => {
		writeFileSync(join(root, "package-lock.json"), "{");
		await expect(scanDependencies(root)).rejects.toThrow("package-lock.json could not be parsed");
		rmSync(join(root, "package-lock.json"));
		writeFileSync(join(root, "go.mod"), Buffer.alloc(MAX_LOCKFILE_BYTES + 1, 0x20));
		await expect(scanDependencies(root)).rejects.toThrow(
			`go.mod is larger than ${MAX_LOCKFILE_BYTES} bytes`,
		);
	});
});
