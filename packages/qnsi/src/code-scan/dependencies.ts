/**
 * Dependency inventory from lockfiles, for `qnsi crypto deps`.
 *
 * Reads the resolved dependency set a repository pins and writes it as a CycloneDX 1.6 SBOM
 * whose components carry package URLs (purl-spec). crypto-inventory-service's SBOM import
 * (POST /crypto/v1/assets/import/sbom) keeps the components that are known cryptographic
 * libraries (services/import-formats/crypto-libraries.ts) and returns the rest as not
 * recognised; nothing is guessed from a name.
 *
 * Lockfiles read, by ecosystem:
 *   npm     package-lock.json (lockfileVersion 1, 2, 3), npm-shrinkwrap.json,
 *           pnpm-lock.yaml (v5, v6, v9), yarn.lock (classic and Berry)
 *   pypi    poetry.lock, uv.lock, requirements*.txt (pinned with ==)
 *   cargo   Cargo.lock
 *   golang  go.mod (require directives)
 *   nuget   packages.lock.json
 * Only files are parsed; nothing is installed, executed or fetched.
 */

import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import { SKIP_DIRS } from "./scanner.js";

export type Ecosystem = "npm" | "pypi" | "cargo" | "golang" | "nuget";

export interface Dependency {
	readonly ecosystem: Ecosystem;
	readonly name: string;
	readonly version: string | null;
	/** Repo-relative POSIX path of the lockfile it came from. */
	readonly lockfile: string;
}

export interface DependencyScan {
	readonly dependencies: readonly Dependency[];
	readonly lockfiles: readonly string[];
}

/** Lockfiles larger than this are refused rather than read partly. */
export const MAX_LOCKFILE_BYTES = 32 * 1024 * 1024;

type Parser = (text: string) => { name: string; version: string | null; ecosystem: Ecosystem }[];

function splitAtVersion(spec: string): [string, string] | null {
	const at = spec.lastIndexOf("@");
	return at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : null;
}

function npmLock(text: string): ReturnType<Parser> {
	const lock = JSON.parse(text) as {
		packages?: Record<string, { version?: unknown; link?: unknown; name?: unknown }>;
		dependencies?: Record<string, unknown>;
	};
	const out: ReturnType<Parser> = [];
	if (lock.packages) {
		for (const [path, entry] of Object.entries(lock.packages)) {
			const at = path.lastIndexOf("node_modules/");
			if (at < 0 || entry.link === true) continue;
			out.push({
				ecosystem: "npm",
				name: path.slice(at + "node_modules/".length),
				version: typeof entry.version === "string" ? entry.version : null,
			});
		}
		return out;
	}
	const walk = (deps: Record<string, unknown> | undefined): void => {
		for (const [name, value] of Object.entries(deps ?? {})) {
			const entry = value as { version?: unknown; dependencies?: Record<string, unknown> };
			out.push({
				ecosystem: "npm",
				name,
				version: typeof entry.version === "string" ? entry.version : null,
			});
			walk(entry.dependencies);
		}
	};
	walk(lock.dependencies);
	return out;
}

function pnpmLock(text: string): ReturnType<Parser> {
	const out: ReturnType<Parser> = [];
	let inPackages = false;
	for (const line of text.split(/\r?\n/)) {
		if (/^\S/.test(line)) {
			inPackages = line.trim() === "packages:";
			continue;
		}
		const key = /^ {2}(\S.*):$/.exec(line)?.[1];
		if (!inPackages || key === undefined) continue;
		const spec = key
			.replace(/^['"]|['"]$/g, "")
			.replace(/^\//, "")
			.replace(/\(.*$/, "");
		const parts = splitAtVersion(spec);
		if (parts) {
			out.push({ ecosystem: "npm", name: parts[0], version: parts[1] });
			continue;
		}
		// lockfileVersion 5: /name/1.2.3 and /@scope/name/1.2.3
		const slash = spec.lastIndexOf("/");
		if (slash > 0)
			out.push({ ecosystem: "npm", name: spec.slice(0, slash), version: spec.slice(slash + 1) });
	}
	return out;
}

function yarnLock(text: string): ReturnType<Parser> {
	const out: ReturnType<Parser> = [];
	let name: string | null = null;
	for (const line of text.split(/\r?\n/)) {
		if (/^[^\s#]/.test(line)) {
			const first = (line.replace(/:$/, "").split(",")[0] as string).trim().replace(/^"|"$/g, "");
			const parts = splitAtVersion(first);
			name = parts && !parts[1].startsWith("workspace:") ? parts[0] : null;
			continue;
		}
		const version = /^ {2}version:? "?([^"\s]+)"?$/.exec(line)?.[1];
		if (name !== null && version !== undefined) {
			out.push({ ecosystem: "npm", name, version });
			name = null;
		}
	}
	return out;
}

/** [[package]] blocks with name and version keys (Cargo.lock, poetry.lock, uv.lock). */
function tomlPackages(ecosystem: Ecosystem): Parser {
	return (text) => {
		const out: ReturnType<Parser> = [];
		let current: { name: string | null; version: string | null } | null = null;
		const flush = () => {
			if (current?.name) out.push({ ecosystem, name: current.name, version: current.version });
		};
		for (const line of text.split(/\r?\n/)) {
			if (line.startsWith("[")) {
				flush();
				current = line.trim() === "[[package]]" ? { name: null, version: null } : null;
				continue;
			}
			const pair = /^(name|version)\s*=\s*"([^"]*)"/.exec(line);
			if (current && pair) current[pair[1] as "name" | "version"] = pair[2] as string;
		}
		flush();
		return out;
	};
}

function requirements(text: string): ReturnType<Parser> {
	const out: ReturnType<Parser> = [];
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.replace(/\s+#.*$/, "").trim();
		const match = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(?:==\s*([^\s;,]+))?/.exec(line);
		if (!match || line.startsWith("-")) continue;
		out.push({ ecosystem: "pypi", name: match[1] as string, version: match[2] ?? null });
	}
	return out;
}

function goMod(text: string): ReturnType<Parser> {
	const out: ReturnType<Parser> = [];
	let block = false;
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.replace(/\/\/.*$/, "").trim();
		if (line === "require (") {
			block = true;
			continue;
		}
		if (block && line === ")") {
			block = false;
			continue;
		}
		const spec = block ? line : /^require\s+(.+)$/.exec(line)?.[1];
		const match = spec ? /^(\S+)\s+(v\S+)$/.exec(spec) : null;
		if (match)
			out.push({ ecosystem: "golang", name: match[1] as string, version: match[2] as string });
	}
	return out;
}

function nugetLock(text: string): ReturnType<Parser> {
	const lock = JSON.parse(text) as {
		dependencies?: Record<string, Record<string, { resolved?: unknown }>>;
	};
	const out: ReturnType<Parser> = [];
	for (const framework of Object.values(lock.dependencies ?? {})) {
		for (const [name, entry] of Object.entries(framework)) {
			out.push({
				ecosystem: "nuget",
				name,
				version: typeof entry.resolved === "string" ? entry.resolved : null,
			});
		}
	}
	return out;
}

/** The parser for a lockfile name, or null when the file is not one. */
export function lockfileParser(fileName: string): Parser | null {
	switch (fileName) {
		case "package-lock.json":
		case "npm-shrinkwrap.json":
			return npmLock;
		case "pnpm-lock.yaml":
			return pnpmLock;
		case "yarn.lock":
			return yarnLock;
		case "Cargo.lock":
			return tomlPackages("cargo");
		case "poetry.lock":
		case "uv.lock":
			return tomlPackages("pypi");
		case "go.mod":
			return goMod;
		case "packages.lock.json":
			return nugetLock;
		default:
			return /^requirements[\w.-]*\.txt$/.test(fileName) ? requirements : null;
	}
}

/** Every lockfile under rootDir (the code scan's skip list applies; symlinks are not followed). */
export async function scanDependencies(
	rootDir: string,
	excludeDirs: readonly string[] = [],
): Promise<DependencyScan> {
	const skip = new Set([...SKIP_DIRS, ...excludeDirs]);
	const dependencies: Dependency[] = [];
	const lockfiles: string[] = [];
	async function walk(dir: string): Promise<void> {
		const entries = await readdir(dir, { withFileTypes: true });
		entries.sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of entries) {
			const fullPath = join(dir, entry.name);
			if (entry.isDirectory() && !skip.has(entry.name)) await walk(fullPath);
			const parse = entry.isFile() ? lockfileParser(entry.name) : null;
			if (!parse) continue;
			const lockfile = relative(rootDir, fullPath).split(sep).join("/");
			if ((await stat(fullPath)).size > MAX_LOCKFILE_BYTES) {
				throw new Error(`${lockfile} is larger than ${MAX_LOCKFILE_BYTES} bytes`);
			}
			let parsed: ReturnType<Parser>;
			try {
				parsed = parse(await readFile(fullPath, "utf8"));
			} catch {
				throw new Error(`${lockfile} could not be parsed`);
			}
			lockfiles.push(lockfile);
			for (const dependency of parsed) dependencies.push({ ...dependency, lockfile });
		}
	}
	await walk(rootDir);
	return { dependencies, lockfiles };
}

/** The package URL of a dependency (purl-spec types npm, pypi, cargo, golang, nuget). */
export function dependencyPurl(dependency: Dependency): string {
	const version = dependency.version ? `@${encodeURIComponent(dependency.version)}` : "";
	const name =
		dependency.ecosystem === "pypi"
			? dependency.name.toLowerCase().replace(/[-_.]+/g, "-")
			: dependency.ecosystem === "nuget"
				? dependency.name.toLowerCase()
				: dependency.name;
	const path = name
		.split("/")
		.map((segment) => encodeURIComponent(segment))
		.join("/");
	return `pkg:${dependency.ecosystem}/${path}${version}`;
}

/**
 * A stable urn:uuid for a repository: the SBOM import keys assets on the document's serial
 * number, so the same --repo-id updates its assets instead of adding new ones on every run.
 */
export function repositorySerialNumber(repoId: string): string {
	const hex = createHash("sha256").update(`qnsi-crypto-deps:${repoId}`).digest("hex");
	const variant = ((Number.parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16);
	return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

/** A CycloneDX 1.6 SBOM with one library component per distinct purl. */
export function dependencySbom(
	scan: DependencyScan,
	options: {
		readonly serialNumber: string;
		readonly subject: string;
		readonly toolVersion: string;
	},
): Record<string, unknown> {
	const components = new Map<string, Record<string, unknown>>();
	for (const dependency of scan.dependencies) {
		const purl = dependencyPurl(dependency);
		if (components.has(purl)) continue;
		components.set(purl, {
			type: "library",
			"bom-ref": purl,
			name: dependency.name,
			...(dependency.version ? { version: dependency.version } : {}),
			purl,
		});
	}
	return {
		bomFormat: "CycloneDX",
		specVersion: "1.6",
		serialNumber: options.serialNumber,
		version: 1,
		metadata: {
			timestamp: new Date().toISOString(),
			tools: {
				components: [
					{
						type: "application",
						group: "@heossihq",
						name: "qnsi",
						version: options.toolVersion,
						description: "qnsi crypto deps",
					},
				],
			},
			component: { type: "application", name: options.subject },
		},
		components: [...components.values()],
	};
}
