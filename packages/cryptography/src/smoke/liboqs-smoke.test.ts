import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PqcAlgorithm } from "../provider.js";

const initializeExternalPqcProvider = vi.fn();

vi.mock("../providers/index.js", () => ({
	initializeExternalPqcProvider: (...args: unknown[]) => initializeExternalPqcProvider(...args),
}));

interface FakeOptions {
	readonly failFor?: ReadonlySet<string>;
	readonly mismatchFor?: ReadonlySet<string>;
	readonly rejectVerifyFor?: ReadonlySet<string>;
	readonly emptyDigestFor?: ReadonlySet<string>;
	readonly throwNonError?: boolean;
}

function fakeProvider(options: FakeOptions = {}) {
	const hashed: string[] = [];
	return {
		hashed,
		provider: {
			name: "fake",
			async generateKeyPair(opts: { algorithm: PqcAlgorithm }) {
				if (options.failFor?.has(opts.algorithm)) {
					if (options.throwNonError) {
						throw "boom";
					}
					throw new Error(`keygen failed for ${opts.algorithm}`);
				}
				return {
					keyPair: {
						algorithm: opts.algorithm,
						publicKey: new Uint8Array([1]),
						privateKey: new Uint8Array([2]),
					},
				};
			},
			async encapsulate(opts: { algorithm: PqcAlgorithm }) {
				return {
					algorithm: opts.algorithm,
					ciphertext: new Uint8Array([3]),
					sharedSecret: new Uint8Array([4]),
				};
			},
			async decapsulate(opts: { algorithm: PqcAlgorithm }) {
				return options.mismatchFor?.has(opts.algorithm) ? new Uint8Array([9]) : new Uint8Array([4]);
			},
			async sign(opts: { algorithm: PqcAlgorithm }) {
				return { algorithm: opts.algorithm, signature: new Uint8Array([5]) };
			},
			async verify(opts: { algorithm: PqcAlgorithm }) {
				return !options.rejectVerifyFor?.has(opts.algorithm);
			},
			async hash(data: Uint8Array) {
				const label = new TextDecoder().decode(data);
				hashed.push(label);
				const empty = [...(options.emptyDigestFor ?? [])].some((alg) => label.endsWith(alg));
				return { digest: empty ? new Uint8Array(0) : new Uint8Array([7]) };
			},
		},
	};
}

class ExitSignal extends Error {
	constructor(readonly code: number | undefined) {
		super(`exit:${code}`);
	}
}

async function runSmoke(): Promise<void> {
	vi.resetModules();
	await import("./liboqs-smoke.js");
}

describe("liboqs smoke probes", () => {
	let log: ReturnType<typeof vi.spyOn>;
	let warn: ReturnType<typeof vi.spyOn>;
	let error: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		initializeExternalPqcProvider.mockReset();
		log = vi.spyOn(console, "log").mockImplementation(() => undefined);
		warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		error = vi.spyOn(console, "error").mockImplementation(() => undefined);
		vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
			throw new ExitSignal(code);
		}) as never);
		vi.stubEnv("PQC_SMOKE_ALGORITHMS", "");
		vi.stubEnv("PQC_SMOKE_STRICT", "");
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
	});

	it("probes every algorithm by default and reports success", async () => {
		const { provider } = fakeProvider();
		initializeExternalPqcProvider.mockResolvedValue(provider);

		await runSmoke();

		const passedLine = log.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
		expect(passedLine).toContain("PQC smoke probes completed: 22/22 algorithms passed");
		expect(passedLine).toContain("(0 core failures, 0 extended failures)");
		expect(warn).not.toHaveBeenCalled();
		expect(error).not.toHaveBeenCalled();
	});

	it("treats whitespace-only PQC_SMOKE_ALGORITHMS as unset", async () => {
		vi.stubEnv("PQC_SMOKE_ALGORITHMS", "   ");
		const { provider } = fakeProvider();
		initializeExternalPqcProvider.mockResolvedValue(provider);

		await runSmoke();

		expect(initializeExternalPqcProvider.mock.calls[0]?.[1].algorithms).toHaveLength(22);
	});

	it("de-duplicates and trims requested algorithms and skips empty tokens", async () => {
		vi.stubEnv("PQC_SMOKE_ALGORITHMS", " kyber-512 , kyber-512,, dilithium-2 ");
		const { provider } = fakeProvider();
		initializeExternalPqcProvider.mockResolvedValue(provider);

		await runSmoke();

		expect(initializeExternalPqcProvider.mock.calls[0]?.[1].algorithms).toEqual([
			"kyber-512",
			"dilithium-2",
		]);
		const out = log.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
		expect(out).toContain("2/2 algorithms passed");
	});

	it("rejects unknown algorithm names", async () => {
		vi.stubEnv("PQC_SMOKE_ALGORITHMS", "kyber-512,not-real");

		await expect(runSmoke()).rejects.toThrow(/Unknown PQC algorithms .*: not-real/);
	});

	it("skips probes with a warning when liboqs is unavailable in non-strict mode", async () => {
		initializeExternalPqcProvider.mockRejectedValue(new Error("no liboqs"));

		await runSmoke();

		expect(error).toHaveBeenCalledWith(
			"Failed to initialise liboqs provider for PQC smoke probes.",
		);
		expect(String(warn.mock.calls[0]?.[0])).toContain("Skipping PQC smoke probes");
	});

	it("exits 1 when liboqs is unavailable in strict mode", async () => {
		vi.stubEnv("PQC_SMOKE_STRICT", "true");
		initializeExternalPqcProvider.mockRejectedValue(new Error("no liboqs"));

		await expect(runSmoke()).rejects.toMatchObject({ code: 1 });
	});

	it("warns about extended-only failures and still completes", async () => {
		const { provider } = fakeProvider({ failFor: new Set(["hqc-128"]) });
		initializeExternalPqcProvider.mockResolvedValue(provider);

		await runSmoke();

		const warned = warn.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
		expect(warned).toContain("Extended PQC algorithm smoke probes failed");
		expect(warned).toContain("  - hqc-128: keygen failed for hqc-128");
		expect(warned).not.toContain("Extended algorithm failures in strict mode");
		const out = log.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
		expect(out).toContain("21/22 algorithms passed (0 core failures, 1 extended failures)");
	});

	it("adds a strict-mode notice for extended failures", async () => {
		vi.stubEnv("PQC_SMOKE_STRICT", "true");
		const { provider } = fakeProvider({ failFor: new Set(["bike-l1"]), throwNonError: true });
		initializeExternalPqcProvider.mockResolvedValue(provider);

		await runSmoke();

		const warned = warn.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
		expect(warned).toContain("  - bike-l1: unknown error");
		expect(warned).toContain("Extended algorithm failures in strict mode: bike-l1");
	});

	it("reports core failures and returns in non-strict mode", async () => {
		const { provider } = fakeProvider({
			mismatchFor: new Set(["kyber-512"]),
			rejectVerifyFor: new Set(["dilithium-2"]),
			emptyDigestFor: new Set(["falcon-512"]),
		});
		initializeExternalPqcProvider.mockResolvedValue(provider);

		await runSmoke();

		const errored = error.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
		expect(errored).toContain("CRITICAL: Core PQC algorithm smoke probes failed:");
		expect(errored).toContain("kyber-512: Derived shared secret did not match encapsulated value");
		expect(errored).toContain("dilithium-2: Signature verification failed");
		expect(errored).toContain("falcon-512: Provider returned empty digest");
		const warned = warn.mock.calls.map((c: unknown[]) => String(c[0])).join("\n");
		expect(warned).toContain("completed with failures in non-strict mode");
		expect(log).not.toHaveBeenCalled();
	});

	it("exits 1 on core failures in strict mode", async () => {
		vi.stubEnv("PQC_SMOKE_STRICT", "true");
		const { provider } = fakeProvider({ failFor: new Set(["kyber-768"]) });
		initializeExternalPqcProvider.mockResolvedValue(provider);

		await expect(runSmoke()).rejects.toMatchObject({ code: 1 });
	});
});
