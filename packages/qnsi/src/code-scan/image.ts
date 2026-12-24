/**
 * Container image inventory, for `qnsi crypto image <reference>`.
 *
 * Pulls an image over the OCI Distribution API (distribution-spec v1.1: GET /v2/<name>/manifests
 * and /blobs, Bearer token challenge per the Docker registry token specification), checks every
 * blob against its sha256 digest, streams the gzip layers in order and reads, as the final
 * filesystem holds them (OCI image-spec layer whiteouts honoured):
 *   - the Debian/Ubuntu package database  var/lib/dpkg/status            -> pkg:deb/<os id>/...
 *   - the Alpine package database          lib/apk/db/installed           -> pkg:apk/<os id>/...
 *   - the distribution identity            etc/os-release, usr/lib/os-release
 *   - every lockfile `qnsi crypto deps` reads (dependencies.ts lockfileParser)
 * The result is a CycloneDX 1.6 SBOM; crypto-inventory-service's SBOM import keeps the
 * components that are known cryptographic libraries. RPM databases are read through rpm.ts
 * (rpmdb.sqlite and Berkeley DB hash); the SUSE ndb format is reported as not read.
 */

import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { createGunzip } from "node:zlib";

import {
	type Dependency,
	dependencySbom,
	lockfileParser,
	repositorySerialNumber,
} from "./dependencies.js";
import { type RpmPackage, rpmBerkeleyPackages, rpmSqlitePackages } from "./rpm.js";

export interface ImageReference {
	readonly registry: string;
	readonly repository: string;
	/** A tag or a sha256 digest. */
	readonly reference: string;
}

export interface ImageCredentials {
	readonly username: string;
	readonly password: string;
}

export interface ImagePackage {
	readonly type: "deb" | "apk" | "rpm";
	readonly namespace: string;
	readonly name: string;
	readonly version: string;
}

export interface ImageInventory {
	readonly reference: ImageReference;
	readonly manifestDigest: string;
	readonly osId: string | null;
	readonly packages: readonly ImagePackage[];
	readonly dependencies: readonly Dependency[];
	/** A package database present in the image that QNSI does not read (SUSE ndb). */
	readonly unreadDatabase: string | null;
}

const DOCKER_HUB = "registry-1.docker.io";
const MANIFEST_TYPES = [
	"application/vnd.oci.image.index.v1+json",
	"application/vnd.oci.image.manifest.v1+json",
	"application/vnd.docker.distribution.manifest.list.v2+json",
	"application/vnd.docker.distribution.manifest.v2+json",
].join(", ");
const GZIP_LAYERS = new Set([
	"application/vnd.oci.image.layer.v1.tar+gzip",
	"application/vnd.docker.image.rootfs.diff.tar.gzip",
]);
export const IMAGE_REQUEST_TIMEOUT_MS = 120_000;
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
/** Files kept from a layer are capped; package databases and lockfiles are far smaller. */
export const MAX_IMAGE_FILE_BYTES = 32 * 1024 * 1024;

/** docker.io/library/nginx:1.27, ghcr.io/org/app@sha256:..., localhost:5000/app */
export function parseImageReference(raw: string): ImageReference {
	const value = raw.trim();
	if (!/^[a-z0-9][a-z0-9._\-/:@]*$/i.test(value))
		throw new Error(`"${raw}" is not an image reference`);
	const [path, digest] = value.split("@", 2) as [string, string | undefined];
	const first = path.split("/")[0] as string;
	const hasRegistry =
		path.includes("/") && (first.includes(".") || first.includes(":") || first === "localhost");
	let registry = hasRegistry ? first : "docker.io";
	let rest = hasRegistry ? path.slice(first.length + 1) : path;
	const colon = rest.lastIndexOf(":");
	const tag = colon > rest.lastIndexOf("/") ? rest.slice(colon + 1) : null;
	if (tag !== null) rest = rest.slice(0, colon);
	if (registry === "docker.io") {
		registry = DOCKER_HUB;
		if (!rest.includes("/")) rest = `library/${rest}`;
	}
	if (digest !== undefined && !/^sha256:[0-9a-f]{64}$/.test(digest)) {
		throw new Error("The image digest must be sha256:<64 hex digits>");
	}
	if (rest.length === 0) throw new Error(`"${raw}" names no repository`);
	return { registry, repository: rest.toLowerCase(), reference: digest ?? tag ?? "latest" };
}

/** Parses a WWW-Authenticate Bearer challenge into its realm, service and scope. */
export function parseBearerChallenge(header: string): Record<string, string> | null {
	if (!/^Bearer\s/i.test(header)) return null;
	const params: Record<string, string> = {};
	for (const match of header.matchAll(/(\w+)="([^"]*)"/g))
		params[match[1] as string] = match[2] as string;
	return params["realm"] ? params : null;
}

class Registry {
	private token: string | null = null;

	constructor(
		private readonly image: ImageReference,
		private readonly credentials: ImageCredentials | null,
	) {}

	private basic(): Record<string, string> {
		if (!this.credentials) return {};
		const pair = Buffer.from(`${this.credentials.username}:${this.credentials.password}`).toString(
			"base64",
		);
		return { Authorization: `Basic ${pair}` };
	}

	private auth(): Record<string, string> {
		return this.token ? { Authorization: `Bearer ${this.token}` } : this.basic();
	}

	private async authenticate(challenge: string | null): Promise<void> {
		const params = challenge ? parseBearerChallenge(challenge) : null;
		if (!params) throw new Error(`${this.image.registry} refused the credentials`);
		const url = new URL(params["realm"] as string);
		if (url.protocol !== "https:") throw new Error("The registry token service must use https");
		if (params["service"]) url.searchParams.set("service", params["service"]);
		url.searchParams.set("scope", params["scope"] ?? `repository:${this.image.repository}:pull`);
		const response = await fetch(url, {
			headers: this.basic(),
			signal: AbortSignal.timeout(IMAGE_REQUEST_TIMEOUT_MS),
		});
		if (!response.ok) throw new Error(`The registry token service answered ${response.status}`);
		const body = (await response.json()) as { token?: unknown; access_token?: unknown };
		const token = typeof body.token === "string" ? body.token : body.access_token;
		if (typeof token !== "string" || token.length === 0)
			throw new Error("The registry token service returned no token");
		this.token = token;
	}

	async get(path: string, accept: string): Promise<Response> {
		const url = `https://${this.image.registry}/v2/${this.image.repository}/${path}`;
		for (let attempt = 0; ; attempt++) {
			const response = await fetch(url, {
				headers: { Accept: accept, ...this.auth() },
				signal: AbortSignal.timeout(IMAGE_REQUEST_TIMEOUT_MS),
			});
			if (response.status === 401 && attempt === 0) {
				await this.authenticate(response.headers.get("www-authenticate"));
				continue;
			}
			if (!response.ok)
				throw new Error(`${this.image.registry} answered ${response.status} for ${path}`);
			return response;
		}
	}
}

interface Descriptor {
	readonly mediaType?: string;
	readonly digest: string;
	readonly size?: number;
	readonly platform?: {
		readonly os?: string;
		readonly architecture?: string;
		readonly variant?: string;
	};
}

async function boundedBytes(response: Response, limit: number): Promise<Buffer> {
	const bytes = Buffer.from(await response.arrayBuffer());
	if (bytes.length > limit) throw new Error("The registry returned a manifest larger than 4 MiB");
	return bytes;
}

/** Resolves the reference to the single-platform image manifest for the requested platform. */
async function resolveManifest(
	registry: Registry,
	reference: string,
	platform: string,
): Promise<{ digest: string; layers: readonly Descriptor[] }> {
	const [wantOs, wantArch, wantVariant] = platform.split("/");
	let ref = reference;
	for (let depth = 0; depth < 2; depth++) {
		const response = await registry.get(`manifests/${ref}`, MANIFEST_TYPES);
		const bytes = await boundedBytes(response, MAX_MANIFEST_BYTES);
		const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
		if (ref.startsWith("sha256:") && digest !== ref)
			throw new Error(`Manifest ${ref} failed its digest check`);
		const manifest = JSON.parse(bytes.toString("utf8")) as {
			manifests?: Descriptor[];
			layers?: Descriptor[];
		};
		if (Array.isArray(manifest.layers)) return { digest, layers: manifest.layers };
		const match = (manifest.manifests ?? []).find(
			(entry) =>
				entry.platform?.os === wantOs &&
				entry.platform?.architecture === wantArch &&
				(wantVariant === undefined || entry.platform?.variant === wantVariant),
		);
		if (!match) throw new Error(`The image has no ${platform} manifest`);
		ref = match.digest;
	}
	throw new Error("The image index points to another index");
}

interface TarEntry {
	readonly path: string;
	readonly type: string;
	readonly size: number;
}

const BLOCK = 512;

function octal(header: Buffer, start: number, length: number): number {
	const text = cString(header, start, length).trim();
	return text.length === 0 ? 0 : Number.parseInt(text, 8);
}

function cString(header: Buffer, start: number, length: number): string {
	return header
		.subarray(start, start + length)
		.toString("utf8")
		.replace(/\0[\s\S]*$/, "");
}

/** The path record of a PAX extended header ("<length> path=<value>\n"). */
export function paxPath(body: Buffer): string | null {
	return /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString("utf8"))?.[1] ?? null;
}

interface Pending {
	readonly entry: TarEntry;
	/** file: handed to onFile; x and L: the next entry's path; skip: discarded. */
	readonly kind: "file" | "skip" | "x" | "L";
	remaining: number;
	pad: number;
	readonly parts: Buffer[];
}

/**
 * Streams a tar archive and hands every entry to `visit`, which says whether it wants the
 * entry's bytes (ustar, GNU long names and PAX path records).
 */
export async function readTar(
	chunks: AsyncIterable<Buffer>,
	visit: (entry: TarEntry) => boolean,
	onFile: (entry: TarEntry, content: Buffer) => void,
): Promise<void> {
	let buffer: Buffer = Buffer.alloc(0);
	let pending: Pending | null = null;
	let nextPath: string | null = null;
	const drain = (): void => {
		for (;;) {
			if (pending) {
				const take = Math.min(pending.remaining + pending.pad, buffer.length);
				const data = Math.min(take, pending.remaining);
				if (pending.kind !== "skip") pending.parts.push(buffer.subarray(0, data));
				pending.remaining -= data;
				pending.pad -= take - data;
				buffer = buffer.subarray(take);
				if (pending.remaining + pending.pad > 0) return;
				const body = Buffer.concat(pending.parts);
				if (pending.kind === "file") onFile(pending.entry, body);
				if (pending.kind === "x") nextPath = paxPath(body);
				if (pending.kind === "L") nextPath = cString(body, 0, body.length);
				pending = null;
				continue;
			}
			if (buffer.length < BLOCK) return;
			const header = buffer.subarray(0, BLOCK);
			buffer = buffer.subarray(BLOCK);
			if (header.every((byte) => byte === 0)) continue;
			const size = octal(header, 124, 12);
			const flag = header[156] as number;
			const type = flag === 0 ? "0" : String.fromCharCode(flag);
			const pad = (BLOCK - (size % BLOCK)) % BLOCK;
			const prefix = cString(header, 345, 155);
			const name = cString(header, 0, 100);
			const path = (nextPath ?? (prefix ? `${prefix}/${name}` : name)).replace(/^(\.\/|\/)+/, "");
			const entry: TarEntry = { path, type, size };
			let kind: Pending["kind"];
			if (type === "x" || type === "L") {
				if (size > 1024 * 1024) throw new Error("A tar long-name record is larger than 1 MiB");
				kind = type;
			} else {
				nextPath = null;
				kind = type !== "g" && visit(entry) ? "file" : "skip";
				if (kind === "file" && size > MAX_IMAGE_FILE_BYTES) {
					throw new Error(`${path} in the image is larger than 32 MiB`);
				}
			}
			pending = { entry, kind, remaining: size, pad, parts: [] };
		}
	};
	for await (const chunk of chunks) {
		buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
		drain();
	}
	if (pending) throw new Error("The image layer ends inside a file");
}

const DPKG = "var/lib/dpkg/status";
const APK = "lib/apk/db/installed";
const OS_RELEASE = new Set(["etc/os-release", "usr/lib/os-release"]);
const RPM_DIRS = ["var/lib/rpm/", "usr/lib/sysimage/rpm/"];
const RPM_FILES = new Set(["Packages", "rpmdb.sqlite", "rpmdb.sqlite-wal", "Packages.db"]);
const isRpm = (path: string) =>
	RPM_DIRS.some((dir) => path.startsWith(dir) && RPM_FILES.has(path.slice(dir.length)));

function baseName(path: string): string {
	return path.slice(path.lastIndexOf("/") + 1);
}

function wanted(path: string): boolean {
	return (
		path === DPKG ||
		path === APK ||
		OS_RELEASE.has(path) ||
		isRpm(path) ||
		lockfileParser(baseName(path)) !== null
	);
}

/** dpkg status stanzas whose Status says installed. */
export function dpkgPackages(text: string): { name: string; version: string }[] {
	const out: { name: string; version: string }[] = [];
	for (const stanza of text.split(/\n\s*\n/)) {
		const field = (key: string) => new RegExp(`^${key}: (.+)$`, "m").exec(stanza)?.[1]?.trim();
		const name = field("Package");
		const version = field("Version");
		if (name && version && /installed$/.test(field("Status") ?? "")) out.push({ name, version });
	}
	return out;
}

/** apk installed database records (P: name, V: version). */
export function apkPackages(text: string): { name: string; version: string }[] {
	const out: { name: string; version: string }[] = [];
	for (const record of text.split(/\n\s*\n/)) {
		const name = /^P:(.+)$/m.exec(record)?.[1];
		const version = /^V:(.+)$/m.exec(record)?.[1];
		if (name && version) out.push({ name, version });
	}
	return out;
}

/** The ID field of os-release (freedesktop os-release(5)). */
export function osReleaseId(text: string): string | null {
	const id = /^ID=("?)([^"\n]+)\1$/m.exec(text)?.[2];
	return id ? id.toLowerCase() : null;
}

async function* gunzipped(response: Response, digest: string): AsyncGenerator<Buffer> {
	const hash = createHash("sha256");
	const source = Readable.fromWeb(response.body as WebReadableStream<Uint8Array>);
	source.on("data", (chunk: Buffer) => hash.update(chunk));
	const gunzip = source.pipe(createGunzip());
	source.on("error", (error) => gunzip.destroy(error));
	for await (const chunk of gunzip) yield chunk as Buffer;
	if (`sha256:${hash.digest("hex")}` !== digest)
		throw new Error(`Blob ${digest} failed its digest check`);
}

/** The RPM packages of whichever rpm database the image carries (sqlite first, as rpm does). */
function rpmPackagesOf(files: ReadonlyMap<string, Buffer>): RpmPackage[] {
	for (const dir of RPM_DIRS) {
		const sqlite = files.get(`${dir}rpmdb.sqlite`);
		if (sqlite) return rpmSqlitePackages(sqlite, files.get(`${dir}rpmdb.sqlite-wal`) ?? null);
		const berkeley = files.get(`${dir}Packages`);
		if (berkeley) return rpmBerkeleyPackages(berkeley);
	}
	return [];
}

/** Pulls an image and reads its package databases and lockfiles. */
export async function inventoryImage(
	raw: string,
	options: { readonly platform: string; readonly credentials: ImageCredentials | null },
): Promise<ImageInventory> {
	const reference = parseImageReference(raw);
	const registry = new Registry(reference, options.credentials);
	const manifest = await resolveManifest(registry, reference.reference, options.platform);
	const files = new Map<string, Buffer>();
	for (const layer of manifest.layers) {
		if (!GZIP_LAYERS.has(layer.mediaType ?? "")) {
			throw new Error(
				`Layer ${layer.digest} is ${layer.mediaType ?? "untyped"}; only gzip layers are read`,
			);
		}
		const response = await registry.get(`blobs/${layer.digest}`, "application/octet-stream");
		await readTar(
			gunzipped(response, layer.digest),
			(entry) => {
				const slash = entry.path.lastIndexOf("/");
				const name = baseName(entry.path);
				if (name === ".wh..wh..opq") {
					const dir = entry.path.slice(0, slash + 1);
					for (const path of [...files.keys()]) if (path.startsWith(dir)) files.delete(path);
					return false;
				}
				if (name.startsWith(".wh.")) {
					const target = `${entry.path.slice(0, slash + 1)}${name.slice(4)}`;
					for (const path of [...files.keys()])
						if (path === target || path.startsWith(`${target}/`)) files.delete(path);
					return false;
				}
				if (entry.type !== "0") return false;
				return wanted(entry.path);
			},
			(entry, content) => files.set(entry.path, content),
		);
	}
	const text = (path: string) => (files.get(path) as Buffer).toString("utf8");
	const release = [...OS_RELEASE].find((path) => files.has(path));
	const osId = release ? osReleaseId(text(release)) : null;
	const namespace = osId ?? "unknown";
	const packages: ImagePackage[] = [
		...(files.has(DPKG)
			? dpkgPackages(text(DPKG)).map((p) => ({ type: "deb" as const, namespace, ...p }))
			: []),
		...(files.has(APK)
			? apkPackages(text(APK)).map((p) => ({ type: "apk" as const, namespace, ...p }))
			: []),
		...rpmPackagesOf(files).map((p) => ({
			type: "rpm" as const,
			namespace,
			name: p.name,
			version: `${p.version}-${p.release}`,
		})),
	];
	const dependencies: Dependency[] = [];
	for (const [path, content] of [...files.entries()].sort(([a], [b]) => a.localeCompare(b))) {
		const parse = lockfileParser(baseName(path));
		if (!parse) continue;
		try {
			for (const dependency of parse(content.toString("utf8")))
				dependencies.push({ ...dependency, lockfile: path });
		} catch {
			throw new Error(`${path} in the image could not be parsed`);
		}
	}
	return {
		reference,
		manifestDigest: manifest.digest,
		osId,
		packages,
		dependencies,
		unreadDatabase: [...files.keys()].find((path) => path.endsWith("/Packages.db")) ?? null,
	};
}

/** The package URL of an OS package (purl-spec deb and apk types, with the distribution). */
export function packagePurl(pkg: ImagePackage): string {
	return `pkg:${pkg.type}/${encodeURIComponent(pkg.namespace)}/${encodeURIComponent(pkg.name)}@${encodeURIComponent(pkg.version)}`;
}

/** A CycloneDX 1.6 SBOM of the image: its OS packages and the packages its lockfiles pin. */
export function imageSbom(inventory: ImageInventory, toolVersion: string): Record<string, unknown> {
	const { registry, repository, reference } = inventory.reference;
	const name = `${registry}/${repository}`;
	const sbom = dependencySbom(
		{ dependencies: inventory.dependencies, lockfiles: [] },
		{
			serialNumber: repositorySerialNumber(`image:${name}:${reference}`),
			subject: name,
			toolVersion,
		},
	);
	const os = inventory.packages.map((pkg) => {
		const purl = packagePurl(pkg);
		return { type: "library", "bom-ref": purl, name: pkg.name, version: pkg.version, purl };
	});
	const metadata = sbom["metadata"] as Record<string, unknown>;
	return {
		...sbom,
		metadata: {
			...metadata,
			component: {
				type: "container",
				name,
				version: reference,
				properties: [{ name: "qnsi:manifestDigest", value: inventory.manifestDigest }],
			},
		},
		components: [...os, ...(sbom["components"] as unknown[])],
	};
}
