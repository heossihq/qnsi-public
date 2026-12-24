import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	rpmBerkeleyDatabase,
	rpmPackage,
	rpmSqliteDatabase,
} from "../__fixtures__/rpm-databases.js";
import {
	apkPackages,
	dpkgPackages,
	imageSbom,
	inventoryImage,
	MAX_IMAGE_FILE_BYTES,
	osReleaseId,
	packagePurl,
	parseBearerChallenge,
	parseImageReference,
	paxPath,
	readTar,
} from "./image.js";

/** One ustar header block (checksums are not verified by the reader). */
function header(path: string, size: number, type = "0", prefix = ""): Buffer {
	const block = Buffer.alloc(512);
	block.write(path.slice(0, 100), 0, "utf8");
	block.write(size.toString(8).padStart(11, "0"), 124, "ascii");
	block.write(type, 156, "ascii");
	block.write("ustar", 257, "ascii");
	block.write(prefix, 345, "utf8");
	return block;
}

function entry(path: string, content: string | Buffer, type = "0", prefix = ""): Buffer {
	const body = Buffer.isBuffer(content) ? content : Buffer.from(content);
	const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
	return Buffer.concat([header(path, body.length, type, prefix), body, pad]);
}

function tar(...entries: Buffer[]): Buffer {
	return Buffer.concat([...entries, Buffer.alloc(1024)]);
}

const sha = (bytes: Buffer) => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

async function* chunks(bytes: Buffer, size: number): AsyncGenerator<Buffer> {
	for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

async function readAll(bytes: Buffer, size = 7) {
	const files: Record<string, string> = {};
	const seen: string[] = [];
	await readTar(
		chunks(bytes, size),
		(e) => {
			seen.push(`${e.type}:${e.path}`);
			return e.path.endsWith(".txt");
		},
		(e, content) => {
			files[e.path] = content.toString("utf8");
		},
	);
	return { files, seen };
}

describe("parseImageReference", () => {
	it("normalises Docker Hub, registries with ports, tags and digests", () => {
		expect(parseImageReference("nginx")).toEqual({
			registry: "registry-1.docker.io",
			repository: "library/nginx",
			reference: "latest",
		});
		expect(parseImageReference("docker.io/acme/App:1.2")).toEqual({
			registry: "registry-1.docker.io",
			repository: "acme/app",
			reference: "1.2",
		});
		expect(parseImageReference("localhost:5000/team/app")).toMatchObject({
			registry: "localhost:5000",
			repository: "team/app",
			reference: "latest",
		});
		expect(parseImageReference("localhost/app:dev")).toMatchObject({ registry: "localhost" });
		const digest = `sha256:${"a".repeat(64)}`;
		expect(parseImageReference(`ghcr.io/org/app:1@${digest}`)).toMatchObject({
			registry: "ghcr.io",
			repository: "org/app",
			reference: digest,
		});
	});
	it("refuses what is not a reference", () => {
		expect(() => parseImageReference("a b")).toThrow("is not an image reference");
		expect(() => parseImageReference("app@sha256:12")).toThrow("sha256:<64 hex digits>");
		expect(() => parseImageReference("ghcr.io/:tag")).toThrow("names no repository");
	});
});

describe("parseBearerChallenge", () => {
	it("reads realm, service and scope", () => {
		expect(
			parseBearerChallenge(
				'Bearer realm="https://auth.docker.io/token",service="registry.docker.io",scope="repository:library/nginx:pull"',
			),
		).toEqual({
			realm: "https://auth.docker.io/token",
			service: "registry.docker.io",
			scope: "repository:library/nginx:pull",
		});
		expect(parseBearerChallenge('Basic realm="x"')).toBeNull();
		expect(parseBearerChallenge('Bearer service="x"')).toBeNull();
	});
});

describe("readTar", () => {
	it("reads ustar, prefix, GNU long-name and PAX paths across chunk boundaries", async () => {
		const longName = `${"d/".repeat(60)}long.txt`;
		const pax = Buffer.from("30 mtime=1700000000.000000000\n22 path=pax/name.txt\n");
		const bytes = tar(
			entry("./a.txt", "alpha"),
			entry("dir/", "", "5"),
			entry("b.txt", "beta", "0", "pre"),
			entry("././@LongLink", `${longName}\0`, "L"),
			entry("truncated", "long"),
			entry("PaxHeader", pax, "x"),
			entry("ignored", "pax"),
			entry("pax_global_header", "9 a=b\n", "g"),
			entry("skip.bin", Buffer.alloc(700, 1)),
			entry("/abs.txt", Buffer.alloc(0)),
		);
		const { files, seen } = await readAll(bytes);
		expect(files).toEqual({
			"a.txt": "alpha",
			"pre/b.txt": "beta",
			[longName]: "long",
			"pax/name.txt": "pax",
			"abs.txt": "",
		});
		expect(seen).toContain("5:dir/");
		expect(seen).toContain("0:skip.bin");
		expect(seen.some((s) => s.startsWith("g:"))).toBe(false);
		const nul = header("z.txt", 1, "\0");
		nul[156] = 0;
		expect(
			(
				await readAll(
					Buffer.concat([nul, Buffer.from("z"), Buffer.alloc(511), Buffer.alloc(1024)]),
					4096,
				)
			).files,
		).toEqual({
			"z.txt": "z",
		});
	});
	it("reads a PAX header without a path, and refuses truncated or oversized entries", async () => {
		expect(paxPath(Buffer.from("20 mtime=1700000000\n"))).toBeNull();
		await expect(readAll(entry("a.txt", "abc").subarray(0, 514))).rejects.toThrow(
			"ends inside a file",
		);
		const huge = header("big.txt", MAX_IMAGE_FILE_BYTES + 1);
		await expect(readAll(huge)).rejects.toThrow("larger than 32 MiB");
		await expect(readAll(header("x", 2 * 1024 * 1024, "L"))).rejects.toThrow("larger than 1 MiB");
		const emptySize = Buffer.alloc(512);
		emptySize.write("e.txt", 0);
		emptySize.write("0", 156);
		expect((await readAll(Buffer.concat([emptySize, Buffer.alloc(1024)]))).files).toEqual({
			"e.txt": "",
		});
	});
});

describe("package databases", () => {
	it("reads installed dpkg packages, apk records and the os-release ID", () => {
		const dpkg = [
			"Package: libssl3",
			"Status: install ok installed",
			"Version: 3.0.13-0ubuntu3",
			"",
			"Package: removed",
			"Status: deinstall ok config-files",
			"Version: 1",
			"",
			"Package: noversion",
			"Status: install ok installed",
			"",
			"Package: nostatus",
			"Version: 1",
		].join("\n");
		expect(dpkgPackages(dpkg)).toEqual([{ name: "libssl3", version: "3.0.13-0ubuntu3" }]);
		expect(apkPackages("C:Q1x\nP:libcrypto3\nV:3.3.2-r1\n\nP:musl\n\nV:1\n")).toEqual([
			{ name: "libcrypto3", version: "3.3.2-r1" },
		]);
		expect(osReleaseId('NAME="Ubuntu"\nID=ubuntu\n')).toBe("ubuntu");
		expect(osReleaseId('ID="Alpine"\n')).toBe("alpine");
		expect(osReleaseId("NAME=x\n")).toBeNull();
	});
	it("writes deb and apk purls with the distribution", () => {
		expect(
			packagePurl({
				type: "deb",
				namespace: "debian",
				name: "libssl3",
				version: "3.0.15-1~deb12u1",
			}),
		).toBe("pkg:deb/debian/libssl3@3.0.15-1~deb12u1");
	});
});

describe("inventoryImage", () => {
	const fetcher = vi.fn<typeof fetch>();
	beforeEach(() => {
		fetcher.mockReset();
		vi.stubGlobal("fetch", fetcher);
	});
	afterEach(() => vi.unstubAllGlobals());

	const base = tar(
		entry("etc/os-release", 'ID=debian\nVERSION_ID="12"\n'),
		entry(
			"var/lib/dpkg/status",
			"Package: libssl3\nStatus: install ok installed\nVersion: 3.0.15\n",
		),
		entry(
			"app/package-lock.json",
			JSON.stringify({ packages: { "node_modules/jose": { version: "5.9.6" } } }),
		),
		entry("old/Cargo.lock", '[[package]]\nname = "ring"\nversion = "0.17.8"\n'),
		entry("cache/go.mod", "require golang.org/x/crypto v0.28.0\n"),
		entry(
			"usr/lib/sysimage/rpm/Packages",
			rpmBerkeleyDatabase([rpmPackage("openssl-libs", "1.0.2k", "24.amzn2")]),
		),
		entry("usr/lib/sysimage/rpm/Packages.db", "suse ndb"),
		entry("usr/bin/link", "", "2"),
	);
	const top = tar(
		entry("old/.wh..wh..opq", ""),
		entry("cache/.wh.go.mod", ""),
		entry("lib/apk/db/installed", "P:libcrypto3\nV:3.3.2-r1\n"),
	);
	const layers = [gzipSync(base), gzipSync(top)];
	const manifest = Buffer.from(
		JSON.stringify({
			schemaVersion: 2,
			layers: layers.map((layer) => ({
				mediaType: "application/vnd.oci.image.layer.v1.tar+gzip",
				digest: sha(layer),
			})),
		}),
	);
	const index = Buffer.from(
		JSON.stringify({
			manifests: [
				{ digest: "sha256:arm", platform: { os: "linux", architecture: "arm64", variant: "v8" } },
				{ digest: sha(manifest), platform: { os: "linux", architecture: "amd64" } },
			],
		}),
	);
	const challenge = 'Bearer realm="https://auth.example.com/token",service="reg"';

	function registry(overrides: Record<string, () => Response> = {}): void {
		fetcher.mockImplementation(async (input, init) => {
			const url = String(input);
			const auth = ((init as RequestInit).headers as Record<string, string>)["Authorization"];
			for (const [match, answer] of Object.entries(overrides))
				if (url.includes(match)) return answer();
			if (url.startsWith("https://auth.example.com/token")) return Response.json({ token: "tok" });
			if (auth !== "Bearer tok")
				return new Response(null, { status: 401, headers: { "www-authenticate": challenge } });
			if (url.endsWith("/manifests/1.0")) return new Response(index);
			if (url.endsWith(`/manifests/${sha(manifest)}`)) return new Response(manifest);
			const layer = layers.find((bytes) => url.endsWith(`/blobs/${sha(bytes)}`));
			return layer ? new Response(layer) : new Response(null, { status: 404 });
		});
	}

	it("authenticates, picks the platform, applies whiteouts and reads every database", async () => {
		registry();
		const inventory = await inventoryImage("registry.example.com/team/app:1.0", {
			platform: "linux/amd64",
			credentials: { username: "u", password: "p" },
		});
		expect(inventory).toMatchObject({
			manifestDigest: sha(manifest),
			osId: "debian",
			unreadDatabase: "usr/lib/sysimage/rpm/Packages.db",
			packages: [
				{ type: "deb", namespace: "debian", name: "libssl3", version: "3.0.15" },
				{ type: "apk", namespace: "debian", name: "libcrypto3", version: "3.3.2-r1" },
				{ type: "rpm", namespace: "debian", name: "openssl-libs", version: "1.0.2k-24.amzn2" },
			],
			dependencies: [
				{ ecosystem: "npm", name: "jose", version: "5.9.6", lockfile: "app/package-lock.json" },
			],
		});
		const tokenCall = fetcher.mock.calls.find(([url]) =>
			String(url).startsWith("https://auth.example.com"),
		);
		expect(String(tokenCall?.[0])).toBe(
			"https://auth.example.com/token?service=reg&scope=repository%3Ateam%2Fapp%3Apull",
		);
		expect(
			((tokenCall as [unknown, RequestInit])[1].headers as Record<string, string>)["Authorization"],
		).toBe(`Basic ${Buffer.from("u:p").toString("base64")}`);
		const sbom = imageSbom(inventory, "1.2.3");
		expect(sbom).toMatchObject({
			metadata: {
				component: {
					type: "container",
					name: "registry.example.com/team/app",
					version: "1.0",
					properties: [{ name: "qnsi:manifestDigest", value: sha(manifest) }],
				},
			},
			components: [
				{ purl: "pkg:deb/debian/libssl3@3.0.15" },
				{ purl: "pkg:apk/debian/libcrypto3@3.3.2-r1" },
				{ purl: "pkg:rpm/debian/openssl-libs@1.0.2k-24.amzn2" },
				{ purl: "pkg:npm/jose@5.9.6" },
			],
		});
		expect(sbom["serialNumber"]).toBe(imageSbom(inventory, "9")["serialNumber"]);
	});

	it("reads an image with no os-release under the unknown namespace, by digest, without credentials", async () => {
		const rpmdb = rpmSqliteDatabase([rpmPackage("openssl")]);
		const plain = gzipSync(
			tar(
				entry("lib/apk/db/installed", "P:openssl\nV:3\n"),
				entry("var/lib/rpm/rpmdb.sqlite", rpmdb.db),
				entry("var/lib/rpm/Packages", "shadowed by the sqlite database"),
			),
		);
		const single = Buffer.from(
			JSON.stringify({
				layers: [
					{ mediaType: "application/vnd.docker.image.rootfs.diff.tar.gzip", digest: sha(plain) },
				],
			}),
		);
		fetcher.mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/manifests/")) return new Response(single);
			return new Response(plain);
		});
		const inventory = await inventoryImage(`ghcr.io/org/app@${sha(single)}`, {
			platform: "linux/arm64/v8",
			credentials: null,
		});
		expect(inventory).toMatchObject({
			osId: null,
			unreadDatabase: null,
			packages: [
				{ namespace: "unknown", type: "apk" },
				{ type: "rpm", name: "openssl", version: "3.5.1-1.el9" },
			],
		});
		expect(imageSbom({ ...inventory, packages: [] }, "1")["components"]).toEqual([]);
	});

	it("fails closed on every registry, digest and format problem", async () => {
		const run = (ref = "registry.example.com/team/app:1.0", platform = "linux/amd64") =>
			inventoryImage(ref, { platform, credentials: null });
		registry();
		await expect(run(undefined, "linux/s390x")).rejects.toThrow("has no linux/s390x manifest");
		await expect(run(undefined, "linux/arm64/v7")).rejects.toThrow(
			"has no linux/arm64/v7 manifest",
		);
		registry({ "/manifests/1.0": () => new Response(null, { status: 401 }) });
		await expect(run()).rejects.toThrow("refused the credentials");
		registry({ "auth.example.com": () => new Response(null, { status: 503 }) });
		await expect(run()).rejects.toThrow("token service answered 503");
		registry({ "auth.example.com": () => Response.json({ access_token: "" }) });
		await expect(run()).rejects.toThrow("returned no token");
		registry({
			"/manifests/1.0": () =>
				new Response(null, {
					status: 401,
					headers: { "www-authenticate": 'Bearer realm="http://auth.example.com/t"' },
				}),
		});
		await expect(run()).rejects.toThrow("token service must use https");
		registry({
			"/manifests/1.0": () =>
				new Response(null, {
					status: 401,
					headers: {
						"www-authenticate":
							'Bearer realm="https://auth.example.com/token",scope="repository:team/app:pull,push"',
					},
				}),
		});
		await expect(run()).rejects.toThrow("answered 401 for manifests/1.0");
		expect(
			String(fetcher.mock.calls.findLast(([u]) => String(u).includes("auth.example.com"))?.[0]),
		).toContain("scope=repository%3Ateam%2Fapp%3Apull%2Cpush");
		registry({ "/manifests/1.0": () => new Response("{}") });
		await expect(run()).rejects.toThrow("has no linux/amd64 manifest");
		registry({
			[`/blobs/${sha(layers[0] as Buffer)}`]: () =>
				new Response(
					new ReadableStream({
						start(controller) {
							controller.error(new Error("connection reset"));
						},
					}),
				),
		});
		await expect(run()).rejects.toThrow("connection reset");
		registry({ "/manifests/1.0": () => new Response(null, { status: 404 }) });
		await expect(run()).rejects.toThrow("answered 404 for manifests/1.0");
		registry({ "/manifests/1.0": () => new Response(Buffer.alloc(4 * 1024 * 1024 + 1)) });
		await expect(run()).rejects.toThrow("larger than 4 MiB");
		const inner = Buffer.from(
			JSON.stringify({
				manifests: [{ digest: "sha256:next", platform: { os: "linux", architecture: "amd64" } }],
			}),
		);
		const outer = Buffer.from(
			JSON.stringify({
				manifests: [{ digest: sha(inner), platform: { os: "linux", architecture: "amd64" } }],
			}),
		);
		registry({
			"/manifests/1.0": () => new Response(outer),
			[`/manifests/${sha(inner)}`]: () => new Response(inner),
		});
		await expect(run()).rejects.toThrow("points to another index");
		registry({ [`/manifests/${sha(manifest)}`]: () => new Response("{}") });
		await expect(run()).rejects.toThrow(`Manifest ${sha(manifest)} failed its digest check`);
		const zstd = Buffer.from(
			JSON.stringify({
				layers: [{ mediaType: "application/vnd.oci.image.layer.v1.tar+zstd", digest: "sha256:z" }],
			}),
		);
		registry({ "/manifests/1.0": () => new Response(zstd) });
		await expect(run()).rejects.toThrow("only gzip layers are read");
		const untyped = Buffer.from(JSON.stringify({ layers: [{ digest: "sha256:z" }] }));
		registry({ "/manifests/1.0": () => new Response(untyped) });
		await expect(run()).rejects.toThrow("is untyped");
		registry({ [`/blobs/${sha(layers[1] as Buffer)}`]: () => new Response(layers[0] as Buffer) });
		await expect(run()).rejects.toThrow("failed its digest check");
		registry({
			[`/blobs/${sha(layers[0] as Buffer)}`]: () => new Response(Buffer.from("not gzip")),
		});
		await expect(run()).rejects.toThrow();
		const badLock = gzipSync(tar(entry("app/package-lock.json", "{")));
		const badManifest = Buffer.from(
			JSON.stringify({
				layers: [
					{ mediaType: "application/vnd.oci.image.layer.v1.tar+gzip", digest: sha(badLock) },
				],
			}),
		);
		registry({
			"/manifests/1.0": () => new Response(badManifest),
			[`/blobs/${sha(badLock)}`]: () => new Response(badLock),
		});
		await expect(run()).rejects.toThrow("app/package-lock.json in the image could not be parsed");
	});
});
