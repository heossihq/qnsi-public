/**
 * `qnsi crypto scan` - source-code cryptography scanning.
 *
 * Runs the @heossihq/qnsi/code-scan engine locally (parse-only, zero network in
 * scan mode) and prints findings as a table, JSON, or a CycloneDX 1.7 CBOM.
 * With --upload, submits a findings-only report (never source code) to
 * POST /proxy/crypto/v1/code-scan-reports using the same HMAC agent protocol
 * as the legacy host agent. Design: docs/design/code-crypto-scanner.md.
 */

import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";

import type { Command } from "commander";

import cliPackage from "../../../package.json" with { type: "json" };
import type { CodeCryptoFinding, ScanSummary } from "../../code-scan/index.js";
import {
	type DependencyScan,
	dependencySbom,
	type ImageInventory,
	imageSbom,
	inventoryImage,
	RULE_SET_VERSION,
	repositorySerialNumber,
	scanDependencies,
	scanDirectory,
} from "../../code-scan/index.js";
import type { CliConfig } from "../config.js";
import { EXIT_CODES } from "../config.js";
import { getAuthHeaders } from "../utils/auth.js";
import { printError, printJson, printSuccess, printTable } from "../utils/output.js";

const UPLOAD_TIMEOUT_MS = 30_000;
/** Server-side cap on findings per report (route schema). */
const MAX_UPLOAD_FINDINGS = 10_000;

/**
 * Derive the HMAC key from the agent bootstrap secret: SHA-256 over the
 * DECODED bytes of the hex secret. Matches agent-auth.ts / legacy host agent.
 */
function deriveHmacKey(secret: string): Buffer {
	return createHash("sha256").update(Buffer.from(secret, "hex")).digest();
}

function signReport(agentId: string, secret: string, rawBody: Buffer): Record<string, string> {
	const timestamp = new Date().toISOString();
	const nonce = randomBytes(16).toString("hex");
	const bodyHash = createHash("sha256").update(rawBody).digest("hex");
	const signature = createHmac("sha256", deriveHmacKey(secret))
		.update(`${timestamp}.${nonce}.${bodyHash}`)
		.digest("hex");

	return {
		"x-agent-id": agentId,
		"x-agent-timestamp": timestamp,
		"x-agent-nonce": nonce,
		"x-agent-body-hash": bodyHash,
		"x-agent-signature": signature,
	};
}

/**
 * Wire shape for one finding - matches codeScanReportSchema exactly. The
 * engine's `classification` field is intentionally NOT sent: the server
 * derives isPqc/isHybrid from the canonical algorithm id and the strict
 * schema rejects unknown keys.
 */
function toWireFinding(finding: CodeCryptoFinding): Record<string, unknown> {
	return {
		path: finding.path,
		line: finding.line,
		language: finding.language,
		library: finding.library,
		ruleId: finding.ruleId,
		algorithm: finding.algorithm,
		category: finding.category,
		confidence: finding.confidence,
		lineHash: finding.lineHash,
		...(finding.keySize !== undefined ? { keySize: finding.keySize } : {}),
		...(finding.testContext !== undefined ? { testContext: finding.testContext } : {}),
	};
}

/** Prefix for QNSI extension properties, matching the crypto-inventory-service export. */
const PROP = "qnsi";

/**
 * Version of the QNSI data carried in the CBOM's `qnsi:` properties. Version 2
 * placed `format`, `schemaVersion`, `summary`, `postureClass` and `occurrences`
 * as invented top-level and component keys, which the CycloneDX 1.7 schema
 * rejects (`additionalProperties: false`). Version 3 carries the same facts in
 * spec-defined places: `properties` name/value pairs and `evidence.occurrences`.
 */
const CBOM_SCHEMA_VERSION = 3;

interface CycloneDxProperty {
	readonly name: string;
	readonly value: string;
}

interface CycloneDxOccurrence {
	readonly location: string;
	readonly line: number;
	readonly additionalContext: string;
}

interface CycloneDxCryptoComponent {
	readonly "bom-ref": string;
	readonly type: "cryptographic-asset";
	readonly name: string;
	readonly cryptoProperties: { readonly assetType: "algorithm" };
	readonly evidence: { readonly occurrences: CycloneDxOccurrence[] };
	readonly properties: readonly CycloneDxProperty[];
}

/** Spec-shaped bom-ref for an algorithm component (unique per algorithm id). */
function algorithmBomRef(algorithm: string): string {
	const slug = algorithm
		.toLowerCase()
		.replace(/[^a-z0-9.-]+/gu, "-")
		.replace(/-+/gu, "-");
	return `crypto/algorithm/${slug}`;
}

/**
 * Local CBOM built from scan findings: a CycloneDX 1.7 document that validates
 * against the published bom-1.7.schema.json (see crypto-scan.cyclonedx.test.ts).
 *
 * One `cryptographic-asset` component per canonical algorithm id. Every finding
 * becomes a standard `evidence.occurrences` entry (repo-relative path and
 * 1-indexed line; never source text). QNSI facts with no CycloneDX field (the
 * format marker, schema version, scan summary, posture class and occurrence
 * count) are `qnsi:`-prefixed `properties`, the same convention the
 * crypto-inventory-service CycloneDX export uses.
 */
function buildLocalCbom(summary: ScanSummary, scannedPath: string): Record<string, unknown> {
	const byAlgorithm = new Map<
		string,
		{
			readonly component: Omit<CycloneDxCryptoComponent, "properties">;
			readonly postureClass: string;
		}
	>();
	for (const finding of summary.findings) {
		let entry = byAlgorithm.get(finding.algorithm);
		if (!entry) {
			entry = {
				component: {
					"bom-ref": algorithmBomRef(finding.algorithm),
					type: "cryptographic-asset",
					name: finding.algorithm,
					cryptoProperties: { assetType: "algorithm" },
					evidence: { occurrences: [] },
				},
				postureClass: finding.classification,
			};
			byAlgorithm.set(finding.algorithm, entry);
		}
		entry.component.evidence.occurrences.push({
			location: finding.path,
			line: finding.line,
			additionalContext: `${finding.library} (rule ${finding.ruleId})`,
		});
	}

	const components: CycloneDxCryptoComponent[] = Array.from(byAlgorithm.values()).map(
		({ component, postureClass }) => ({
			...component,
			properties: [
				{ name: `${PROP}:postureClass`, value: postureClass },
				{ name: `${PROP}:occurrences`, value: String(component.evidence.occurrences.length) },
			],
		}),
	);

	const count = (classification: string): string =>
		String(summary.findings.filter((f) => f.classification === classification).length);

	return {
		bomFormat: "CycloneDX",
		specVersion: "1.7",
		serialNumber: `urn:uuid:${randomUUID()}`,
		version: 1,
		metadata: {
			timestamp: new Date().toISOString(),
			tools: {
				components: [
					{
						type: "application",
						group: "@heossihq",
						name: "qnsi",
						version: cliPackage.version,
						description: "qnsi crypto scan",
					},
				],
			},
			component: { type: "application", name: scannedPath },
			properties: [
				{ name: `${PROP}:format`, value: "qnsi-cbom-aggregate" },
				{ name: `${PROP}:schemaVersion`, value: String(CBOM_SCHEMA_VERSION) },
				{ name: `${PROP}:ruleSetVersion`, value: RULE_SET_VERSION },
				{ name: `${PROP}:summary:filesScanned`, value: String(summary.filesScanned) },
				{ name: `${PROP}:summary:filesSkipped`, value: String(summary.filesSkipped) },
				{ name: `${PROP}:summary:totalFindings`, value: String(summary.findings.length) },
				{ name: `${PROP}:summary:classical`, value: count("classical") },
				{ name: `${PROP}:summary:pqc`, value: count("pqc") },
				{ name: `${PROP}:summary:hybrid`, value: count("hybrid") },
				{ name: `${PROP}:summary:truncated`, value: String(summary.truncated) },
			],
		},
		components,
	};
}

/** Values of the program-level `--output <format>` option (see cli/program.ts). */
const GLOBAL_OUTPUT_FORMATS = new Set(["json", "table", "yaml"]);

/**
 * Resolve `crypto scan --output <file>`.
 *
 * The program declares a global `--output <format>`, and commander recognises
 * program options anywhere on the command line unless positional options are
 * enabled. So in `qnsi crypto scan . --output out.json` the value lands on the
 * PROGRAM option, and this subcommand's own `--output` stays undefined. Enabling
 * positional options would break the documented `qnsi kms keys list --output
 * json` form for every other command, so instead this command reads the value
 * wherever commander put it, counting only a value the user typed (source
 * "cli"), never the global "table" default.
 */
function resolveOutputFile(command: Command): string | undefined {
	if (command.getOptionValueSourceWithGlobals("output") !== "cli") return undefined;
	return (command.optsWithGlobals() as { output?: string }).output;
}

interface CryptoScanOptions {
	readonly format?: "table" | "json" | "cbom";
	readonly exclude?: string;
	readonly maxFindings?: string;
	readonly upload?: boolean;
	readonly repoId?: string;
	readonly repoName?: string;
	readonly ref?: string;
	readonly commit?: string;
	readonly agentId?: string;
	readonly agentSecret?: string;
}

async function uploadReport(
	config: CliConfig,
	options: CryptoScanOptions,
	summary: ScanSummary,
	scannedPath: string,
): Promise<boolean> {
	const agentId = options.agentId ?? process.env["QNSI_AGENT_ID"];
	const agentSecret = options.agentSecret ?? process.env["QNSI_AGENT_SECRET"];
	const tenantId = config.tenantId;
	const edgeGatewayUrl = config.edgeGatewayUrl;

	if (!agentId || !agentSecret) {
		printError(
			"--upload requires agent credentials (--agent-id/--agent-secret or QNSI_AGENT_ID/QNSI_AGENT_SECRET). Register a scanner agent under Crypto Posture → Agents.",
		);
		return false;
	}
	if (!tenantId) {
		printError("--upload requires QNSI_TENANT_ID");
		return false;
	}
	if (!edgeGatewayUrl) {
		printError("--upload requires QNSI_EDGE_GATEWAY_URL");
		return false;
	}
	if (!options.repoId) {
		printError("--upload requires --repo-id (stable identifier used to dedupe rescans)");
		return false;
	}
	if (summary.findings.length > MAX_UPLOAD_FINDINGS) {
		printError(
			`Scan produced ${summary.findings.length} findings; the ingest cap is ${MAX_UPLOAD_FINDINGS}. Narrow the scan with --exclude.`,
		);
		return false;
	}

	const report = {
		agentId,
		repo: {
			id: options.repoId,
			name: options.repoName ?? basename(scannedPath),
			...(options.ref ? { ref: options.ref } : {}),
			...(options.commit ? { commitSha: options.commit } : {}),
		},
		scannedAt: new Date().toISOString(),
		scannerVersion: cliPackage.version,
		ruleSetVersion: RULE_SET_VERSION,
		findings: summary.findings.map(toWireFinding),
	};

	const rawBody = Buffer.from(JSON.stringify(report), "utf8");
	const url = `${edgeGatewayUrl.replace(/\/$/, "")}/proxy/crypto/v1/code-scan-reports`;

	const response = await fetch(url, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"x-qnsi-tenant": tenantId,
			...signReport(agentId, agentSecret, rawBody),
		},
		body: rawBody,
		signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
	});

	if (response.status !== 202) {
		const errorText = await response.text();
		printError(`Upload failed: ${response.status} ${errorText}`);
		return false;
	}

	const accepted = (await response.json()) as { findingCount?: number; bodyHash?: string };
	printSuccess(
		`Uploaded ${accepted.findingCount ?? summary.findings.length} findings (bodyHash ${accepted.bodyHash ?? "n/a"}). They enter the CBOM on the next discovery run of the code_repo source.`,
	);
	return true;
}

/** Components per SBOM upload: keeps each request well under the service's 2 MiB body limit. */
export const DEPS_UPLOAD_CHUNK = 2000;

interface CryptoDepsOptions {
	readonly exclude?: string;
	readonly upload?: boolean;
	readonly repoId?: string;
	readonly format?: "table" | "sbom";
}

interface SbomImportAnswer {
	readonly summary?: { readonly total?: number };
	readonly message?: string;
}

/** Sends the SBOM in chunks that share its serial number, so the import stays idempotent. */
async function uploadSbom(
	config: CliConfig,
	sbom: Record<string, unknown>,
): Promise<number | null> {
	if (!config.apiKey && !config.serviceId) {
		printError("--upload requires QNSI_API_KEY");
		return null;
	}
	const headers = await getAuthHeaders(config);
	const url = `${(config.edgeGatewayUrl as string).replace(/\/$/, "")}/proxy/crypto/v1/assets/import/sbom`;
	const components = sbom["components"] as unknown[];
	let stored = 0;
	for (let start = 0; start === 0 || start < components.length; start += DEPS_UPLOAD_CHUNK) {
		const document = { ...sbom, components: components.slice(start, start + DEPS_UPLOAD_CHUNK) };
		const response = await fetch(url, {
			method: "POST",
			headers,
			body: JSON.stringify({ document }),
			signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
		});
		const answer = (await response.json().catch(() => ({}))) as SbomImportAnswer;
		if (response.status !== 201) {
			printError(`Upload failed: ${response.status} ${answer.message ?? ""}`.trim());
			return null;
		}
		stored += answer.summary?.total ?? 0;
	}
	return stored;
}

interface CryptoImageOptions {
	readonly platform: string;
	readonly format?: "table" | "sbom";
	readonly upload?: boolean;
}

function imageCredentials(): { username: string; password: string } | null {
	const username = process.env["QNSI_REGISTRY_USERNAME"];
	const password = process.env["QNSI_REGISTRY_PASSWORD"];
	return username && password ? { username, password } : null;
}

export function registerCryptoScanCommands(program: Command, config: CliConfig): void {
	const crypto = program
		.command("crypto")
		.description("Cryptographic inventory commands (source-code scanning)");

	crypto
		.command("scan [directory]")
		.description(
			"Scan source code for classical/PQC cryptography usage (local, parse-only; code never leaves this machine)",
		)
		.option("--format <format>", "Output format: table | json | cbom", "table")
		.option("--output <file>", "Write output to a file instead of stdout")
		.option("--exclude <dirs>", "Comma-separated extra directory names to skip")
		.option("--max-findings <n>", "Stop after N findings (reported as truncated)")
		.option("--upload", "Upload findings to the QNSI crypto inventory (requires agent credentials)")
		.option("--repo-id <id>", "Stable repository id for upload dedup (required with --upload)")
		.option("--repo-name <name>", "Repository display name (default: directory basename)")
		.option("--ref <ref>", "Git ref being scanned (upload metadata)")
		.option("--commit <sha>", "Git commit SHA being scanned (upload metadata)")
		.option("--agent-id <id>", "Scanner agent id (or QNSI_AGENT_ID)")
		.option("--agent-secret <secret>", "Scanner agent secret (or QNSI_AGENT_SECRET)")
		.action(async (directory: string | undefined, options: CryptoScanOptions, command: Command) => {
			const scannedPath = resolve(directory ?? ".");
			// commander supplies the "table" default, so no fallback arm is reachable.
			const format = options.format;
			const outputFile = resolveOutputFile(command);

			if (
				outputFile !== undefined &&
				(outputFile.trim() === "" || GLOBAL_OUTPUT_FORMATS.has(outputFile))
			) {
				printError(
					`--output takes a file path for crypto scan, not "${outputFile}". Choose the format with --format json or --format cbom, and pass a file path to --output.`,
				);
				process.exit(EXIT_CODES.INVALID_ARGUMENTS);
				return;
			}
			if (outputFile !== undefined && format !== "json" && format !== "cbom") {
				printError("--output <file> requires --format json or --format cbom");
				process.exit(EXIT_CODES.INVALID_ARGUMENTS);
				return;
			}

			let summary: ScanSummary;
			try {
				summary = await scanDirectory({
					rootDir: scannedPath,
					...(options.exclude
						? { excludeDirs: options.exclude.split(",").map((d) => d.trim()) }
						: {}),
					...(options.maxFindings ? { maxFindings: Number.parseInt(options.maxFindings, 10) } : {}),
				});
			} catch (err) {
				printError(`Scan failed: ${err instanceof Error ? err.message : String(err)}`);
				process.exit(EXIT_CODES.GENERAL_ERROR);
				return;
			}

			if (summary.truncated) {
				printError(
					`Warning: finding cap reached - results are TRUNCATED (${summary.findings.length} findings).`,
				);
			}

			if (format === "cbom") {
				const cbom = buildLocalCbom(summary, scannedPath);
				if (outputFile) {
					await writeFile(outputFile, `${JSON.stringify(cbom, null, "\t")}\n`, "utf8");
					printSuccess(`CBOM written to ${outputFile}`);
				} else {
					printJson(cbom);
				}
			} else if (format === "json") {
				const payload = {
					scannedPath,
					filesScanned: summary.filesScanned,
					filesSkipped: summary.filesSkipped,
					truncated: summary.truncated,
					findings: summary.findings,
				};
				if (outputFile) {
					await writeFile(outputFile, `${JSON.stringify(payload, null, "\t")}\n`, "utf8");
					printSuccess(`Findings written to ${outputFile}`);
				} else {
					printJson(payload);
				}
			} else {
				printTable(
					summary.findings.map((f) => ({
						path: `${f.path}:${f.line}`,
						algorithm: f.algorithm,
						class: f.classification,
						confidence: f.confidence,
						rule: f.ruleId,
					})),
				);
				printSuccess(
					`${summary.findings.length} findings in ${summary.filesScanned} files (${summary.filesSkipped} skipped)`,
				);
			}

			if (options.upload) {
				const ok = await uploadReport(config, options, summary, scannedPath);
				if (!ok) {
					process.exit(EXIT_CODES.INVALID_ARGUMENTS);
					return;
				}
			}
		});

	crypto
		.command("image <reference>")
		.description(
			"Pull a container image (OCI Distribution API) and report its Debian and Alpine packages and the packages its lockfiles pin; --upload adds the cryptographic libraries to the inventory",
		)
		.option("--platform <os/arch[/variant]>", "Platform of a multi-platform image", "linux/amd64")
		.option("--format <format>", "Output format: table | sbom", "table")
		.option("--upload", "Import the SBOM into the QNSI crypto inventory (requires QNSI_API_KEY)")
		.action(async (reference: string, options: CryptoImageOptions) => {
			if (options.format !== "table" && options.format !== "sbom") {
				printError("--format must be table or sbom");
				process.exit(EXIT_CODES.INVALID_ARGUMENTS);
				return;
			}
			let inventory: ImageInventory;
			try {
				inventory = await inventoryImage(reference, {
					platform: options.platform,
					credentials: imageCredentials(),
				});
			} catch (err) {
				printError(`Image scan failed: ${(err as Error).message}`);
				process.exit(EXIT_CODES.GENERAL_ERROR);
				return;
			}
			const sbom = imageSbom(inventory, cliPackage.version);
			if (options.format === "sbom") {
				printJson(sbom);
			} else {
				printTable({
					image: `${inventory.reference.registry}/${inventory.reference.repository}:${inventory.reference.reference}`,
					digest: inventory.manifestDigest,
					os: inventory.osId ?? "unknown",
					osPackages: inventory.packages.length,
					lockfilePackages: inventory.dependencies.length,
				});
			}
			if (inventory.unreadDatabase) {
				printError(
					`${inventory.unreadDatabase} is a SUSE package database, which is not read: its OS packages are not in the SBOM. Lockfiles are.`,
				);
			}
			if (options.upload) {
				const stored = await uploadSbom(config, sbom);
				if (stored === null) {
					process.exit(EXIT_CODES.GENERAL_ERROR);
					return;
				}
				printSuccess(
					`Imported ${stored} cryptographic libraries from the image. Other packages are not cryptographic libraries QNSI recognises and were left out.`,
				);
			}
		});

	crypto
		.command("deps [directory]")
		.description(
			"Read lockfiles (npm, pnpm, yarn, Cargo, Poetry, uv, pip, Go, NuGet) and report the dependency set as a CycloneDX SBOM; --upload adds the cryptographic libraries to the inventory",
		)
		.option("--format <format>", "Output format: table | sbom", "table")
		.option("--exclude <dirs>", "Comma-separated extra directory names to skip")
		.option("--upload", "Import the SBOM into the QNSI crypto inventory (requires QNSI_API_KEY)")
		.option("--repo-id <id>", "Stable repository id; the same id updates the same assets")
		.action(async (directory: string | undefined, options: CryptoDepsOptions) => {
			const scannedPath = resolve(directory ?? ".");
			if (options.format !== "table" && options.format !== "sbom") {
				printError("--format must be table or sbom");
				process.exit(EXIT_CODES.INVALID_ARGUMENTS);
				return;
			}
			if (options.upload && !options.repoId) {
				printError("--upload requires --repo-id (stable identifier used to dedupe rescans)");
				process.exit(EXIT_CODES.INVALID_ARGUMENTS);
				return;
			}
			let scan: DependencyScan;
			try {
				scan = await scanDependencies(
					scannedPath,
					options.exclude ? options.exclude.split(",").map((d) => d.trim()) : [],
				);
			} catch (err) {
				printError(`Dependency scan failed: ${(err as Error).message}`);
				process.exit(EXIT_CODES.GENERAL_ERROR);
				return;
			}
			const sbom = dependencySbom(scan, {
				serialNumber: repositorySerialNumber(options.repoId ?? scannedPath),
				subject: basename(scannedPath),
				toolVersion: cliPackage.version,
			});
			const components = sbom["components"] as unknown[];
			if (options.format === "sbom") {
				printJson(sbom);
			} else {
				printTable(
					scan.lockfiles.map((lockfile) => ({
						lockfile,
						dependencies: scan.dependencies.filter((d) => d.lockfile === lockfile).length,
					})),
				);
				printSuccess(
					`${components.length} distinct packages in ${scan.lockfiles.length} lockfiles`,
				);
			}
			if (options.upload) {
				const stored = await uploadSbom(config, sbom);
				if (stored === null) {
					process.exit(EXIT_CODES.GENERAL_ERROR);
					return;
				}
				printSuccess(
					`Imported ${stored} cryptographic libraries. Other packages are not cryptographic libraries QNSI recognises and were left out.`,
				);
			}
		});
}
