/**
 * Regression guards for two defects in the published `qnsi crypto scan` CLI:
 *
 * 1. `--format cbom` was labelled CycloneDX 1.7 but failed the official
 *    CycloneDX 1.7 JSON schema (invented `format`, `schemaVersion`, `summary`
 *    root keys and `postureClass`, `occurrences` component keys).
 * 2. `--output <file>` never wrote the file: the program-level
 *    `--output <format>` option captured the value.
 *
 * Both tests drive the REAL program (buildProgram: the same global options as
 * the shipped bin) and the real scanner over files on disk, and validate the
 * output with Ajv against the CycloneDX 1.7.2 schemas vendored, unmodified in
 * value, under src/__fixtures__/cyclonedx-1.7.2 (source, license and digests in
 * SOURCE.txt there).
 */

import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildProgram } from "../program.js";
import { mockConfig, setupTestEnvironment } from "./test-utils.js";

const SCHEMA_DIR = join(import.meta.dirname, "..", "..", "__fixtures__", "cyclonedx-1.7.2");

/** sha256 over JSON.stringify(JSON.parse(upstream bytes)) for CycloneDX tag 1.7.2. */
const UPSTREAM_CANONICAL_SHA256: Readonly<Record<string, string>> = {
	"bom-1.7.schema.json": "71152f97948eeeca2fd4a1434a9d29aab35d377be11828b504d029dfeeb1925a",
	"cryptography-defs.schema.json":
		"95897594e42f7229523fd7a03272da284e0591b1c49550a8b62a355df6357249",
	"jsf-0.82.schema.json": "2faf5eb3651f2ae5f46091a131770d8d847bbd121139d19c85fc7051bfa58c46",
	"spdx.schema.json": "33863a360fc4d348e183d89c1ca7aa0877f481e7eb55be2d4102a30386188a10",
};

interface AjvError {
	readonly instancePath: string;
	readonly message?: string;
	readonly params: Record<string, unknown>;
}
type Validator = ((data: unknown) => boolean) & { errors?: AjvError[] | null };

interface Property {
	readonly name: string;
	readonly value: string;
}
interface CbomDocument {
	readonly bomFormat: string;
	readonly specVersion: string;
	readonly serialNumber: string;
	readonly metadata: { readonly properties: Property[] };
	readonly components: Array<{
		readonly "bom-ref": string;
		readonly name: string;
		readonly type: string;
		readonly evidence: {
			readonly occurrences: Array<{ location: string; line: number; additionalContext: string }>;
		};
		readonly properties: Property[];
	}>;
}

function prop(properties: readonly Property[], name: string): string | undefined {
	return properties.find((p) => p.name === name)?.value;
}

describe("qnsi crypto scan: CycloneDX 1.7 conformance and --output", () => {
	let validate: Validator;
	let env: ReturnType<typeof setupTestEnvironment>;
	let dir: string;

	beforeAll(async () => {
		const read = async (name: string): Promise<unknown> =>
			JSON.parse(await readFile(join(SCHEMA_DIR, name), "utf8"));
		// The CycloneDX 1.7 schema is draft-07 (Ajv's default dialect). It refers
		// to the SPDX, JSF and cryptography-defs schemas by absolute $id, so they
		// are registered first. Ajv ships CJS; createRequire loads its constructor.
		const Ajv = createRequire(import.meta.url)("ajv") as new (
			opts: Record<string, unknown>,
		) => { addSchema: (schema: unknown) => unknown; compile: (schema: unknown) => Validator };
		const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
		ajv.addSchema(await read("spdx.schema.json"));
		ajv.addSchema(await read("jsf-0.82.schema.json"));
		ajv.addSchema(await read("cryptography-defs.schema.json"));
		validate = ajv.compile(await read("bom-1.7.schema.json"));
	});

	beforeEach(async () => {
		env = setupTestEnvironment();
		dir = await mkdtemp(join(tmpdir(), "qnsi-cdx-"));
		await writeFile(
			join(dir, "keys.ts"),
			[
				'generateKeyPairSync("rsa", { modulusLength: 2048 });',
				'createHash("md5").update(a);',
				'createHash("md5").update(b);',
				'generateKeyPairSync("ml-dsa-65");',
			].join("\n"),
		);
		await writeFile(join(dir, "legacy.py"), "h = hashlib.sha1(data)");
		await writeFile(join(dir, "tls.conf"), "groups = X25519MLKEM768");
	});

	afterEach(async () => {
		env.cleanup();
		await rm(dir, { recursive: true, force: true });
	});

	async function qnsi(...argv: string[]): Promise<void> {
		try {
			await buildProgram(mockConfig).parseAsync(["node", "qnsi", ...argv]);
		} catch {
			// process.exit is mocked; commander may throw after it
		}
	}

	it("vendors the CycloneDX 1.7.2 schemas with their upstream JSON value", async () => {
		for (const [name, digest] of Object.entries(UPSTREAM_CANONICAL_SHA256)) {
			const value = JSON.parse(await readFile(join(SCHEMA_DIR, name), "utf8"));
			const actual = createHash("sha256").update(JSON.stringify(value)).digest("hex");
			expect({ name, digest: actual }).toEqual({ name, digest });
		}
	});

	it("emits a CBOM that validates against the official CycloneDX 1.7 schema", async () => {
		const outFile = join(dir, "qnsi-code.cbom.json");
		await qnsi("crypto", "scan", dir, "--format", "cbom", "--output", outFile);

		const cbom = JSON.parse(await readFile(outFile, "utf8")) as CbomDocument;
		const ok = validate(cbom);
		expect(validate.errors ?? []).toEqual([]);
		expect(ok).toBe(true);

		expect(cbom.bomFormat).toBe("CycloneDX");
		expect(cbom.specVersion).toBe("1.7");
		expect(cbom.serialNumber).toMatch(
			/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
		);

		// QNSI facts travel as qnsi:-namespaced properties, not invented keys.
		const meta = cbom.metadata.properties;
		expect(prop(meta, "qnsi:format")).toBe("qnsi-cbom-aggregate");
		expect(prop(meta, "qnsi:schemaVersion")).toBe("3");
		expect(prop(meta, "qnsi:ruleSetVersion")).toMatch(/^\d+\.\d+\.\d+$/);
		expect(prop(meta, "qnsi:summary:filesScanned")).toBe("3");
		// Two rules match the ml-dsa-65 line (keypair API and explicit id): 7 findings.
		expect(prop(meta, "qnsi:summary:totalFindings")).toBe("7");
		expect(prop(meta, "qnsi:summary:classical")).toBe("4");
		expect(prop(meta, "qnsi:summary:pqc")).toBe("2");
		expect(prop(meta, "qnsi:summary:hybrid")).toBe("1");
		expect(prop(meta, "qnsi:summary:truncated")).toBe("false");

		const md5 = cbom.components.find((c) => c.name === "md5");
		expect(md5?.type).toBe("cryptographic-asset");
		expect(md5?.["bom-ref"]).toBe("crypto/algorithm/md5");
		expect(md5 && prop(md5.properties, "qnsi:postureClass")).toBe("classical");
		expect(md5 && prop(md5.properties, "qnsi:occurrences")).toBe("2");
		expect(md5?.evidence.occurrences.map((o) => `${o.location}:${o.line}`)).toEqual([
			"keys.ts:2",
			"keys.ts:3",
		]);
		const hybrid = cbom.components.find((c) => c.name === "x25519mlkem768");
		expect(hybrid && prop(hybrid.properties, "qnsi:postureClass")).toBe("hybrid");
		expect(hybrid?.evidence.occurrences[0]?.location).toBe("tls.conf");
		const pqc = cbom.components.find((c) => c.name === "ml-dsa-65");
		expect(pqc && prop(pqc.properties, "qnsi:postureClass")).toBe("pqc");
	});

	it("validates the stdout CBOM too, including an empty scan", async () => {
		await qnsi("crypto", "scan", dir, "--format", "cbom");
		const printed = env.mockLog.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith("{"));
		expect(validate(JSON.parse(String(printed)))).toBe(true);

		const empty = await mkdtemp(join(tmpdir(), "qnsi-cdx-empty-"));
		const emptyOut = join(empty, "empty.cbom.json");
		await qnsi("crypto", "scan", empty, "--format", "cbom", "--output", emptyOut);
		const emptyCbom = JSON.parse(await readFile(emptyOut, "utf8")) as CbomDocument;
		await rm(empty, { recursive: true, force: true });
		expect(validate(emptyCbom)).toBe(true);
		expect(emptyCbom.components).toEqual([]);
	});

	it("writes --output <file> through the real program for json and cbom", async () => {
		const jsonFile = join(dir, "findings.json");
		await qnsi("crypto", "scan", dir, "--format", "json", "--output", jsonFile);
		const payload = JSON.parse(await readFile(jsonFile, "utf8")) as { findings: unknown[] };
		expect(payload.findings).toHaveLength(7);
		expect(env.mockLog.mock.calls.join(" ")).toContain(`Findings written to ${jsonFile}`);

		// The = form and the option placed before the subcommand resolve the same way.
		const eqFile = join(dir, "eq.cbom.json");
		await qnsi("crypto", "scan", dir, "--format", "cbom", `--output=${eqFile}`);
		expect((JSON.parse(await readFile(eqFile, "utf8")) as CbomDocument).bomFormat).toBe(
			"CycloneDX",
		);
		const beforeFile = join(dir, "before.cbom.json");
		await qnsi("--output", beforeFile, "crypto", "scan", dir, "--format", "cbom");
		expect((JSON.parse(await readFile(beforeFile, "utf8")) as CbomDocument).specVersion).toBe(
			"1.7",
		);
		expect(env.mockExit).not.toHaveBeenCalled();
	});

	it("rejects --output values that would be silently ignored or mistaken for a format", async () => {
		await qnsi("crypto", "scan", dir, "--output", join(dir, "table.txt"));
		expect(env.mockError.mock.calls.join(" ")).toContain(
			"--output <file> requires --format json or --format cbom",
		);
		expect(env.mockExit).toHaveBeenCalledWith(2);

		for (const value of ["json", "  "]) {
			env.mockError.mockClear();
			env.mockExit.mockClear();
			await qnsi("crypto", "scan", dir, "--format", "json", "--output", value);
			expect(env.mockError.mock.calls.join(" ")).toContain(
				"--output takes a file path for crypto scan",
			);
			expect(env.mockExit).toHaveBeenCalledWith(2);
		}
	});
});
