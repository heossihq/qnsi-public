import { describe, expect, it } from "vitest";

import type { PqcProvider } from "../provider.js";
import { PqcFuzzer } from "./pqc-fuzzer.js";

interface Behaviour {
	readonly keyPair?: () => { publicKey?: Uint8Array; privateKey?: Uint8Array };
	readonly generateKeyPairThrows?: (call: number) => unknown;
	readonly encapsulate?: () => { ciphertext?: Uint8Array; sharedSecret?: Uint8Array };
	readonly decapsulate?: () => Uint8Array;
	readonly sign?: (data: Uint8Array) => { signature?: Uint8Array };
	readonly signThrows?: (data: Uint8Array) => unknown;
	readonly verify?: (data: Uint8Array, original: Uint8Array | undefined) => boolean;
}

function makeProvider(behaviour: Behaviour = {}) {
	const seeds: Array<Uint8Array | undefined> = [];
	let keyCalls = 0;
	let firstSigned: Uint8Array | undefined;
	const provider: PqcProvider = {
		name: "fake",
		async generateKeyPair(options) {
			const call = keyCalls++;
			seeds.push((options as { seed?: Uint8Array }).seed);
			const thrown = behaviour.generateKeyPairThrows?.(call);
			if (thrown !== undefined) {
				throw thrown;
			}
			const pair = behaviour.keyPair?.() ?? {
				publicKey: new Uint8Array([1]),
				privateKey: new Uint8Array([2]),
			};
			return { keyPair: { algorithm: options.algorithm, ...pair } as never };
		},
		async encapsulate(options) {
			const enc = behaviour.encapsulate?.() ?? {
				ciphertext: new Uint8Array([3]),
				sharedSecret: new Uint8Array([4]),
			};
			return { algorithm: options.algorithm, ...enc } as never;
		},
		async decapsulate() {
			return behaviour.decapsulate?.() ?? new Uint8Array([4]);
		},
		async sign(options) {
			const thrown = behaviour.signThrows?.(options.data);
			if (thrown !== undefined) {
				throw thrown;
			}
			firstSigned ??= options.data;
			return {
				algorithm: options.algorithm,
				...(behaviour.sign?.(options.data) ?? { signature: new Uint8Array([5]) }),
			} as never;
		},
		async verify(options) {
			return behaviour.verify
				? behaviour.verify(options.data, firstSigned)
				: options.data === firstSigned;
		},
		async hash() {
			return { digest: new Uint8Array([7]) } as never;
		},
	};
	return { provider, seeds };
}

describe("PqcFuzzer.fuzzKeyGeneration", () => {
	it("passes with defaults of 1000 iterations and no seed", async () => {
		const { provider, seeds } = makeProvider();
		const result = await new PqcFuzzer(provider).fuzzKeyGeneration({ algorithm: "kyber-512" });
		expect(result).toMatchObject({
			algorithm: "kyber-512",
			iterations: 1000,
			passed: 1000,
			failed: 0,
		});
		expect(result.errors).toEqual([]);
		expect(seeds.every((s) => s === undefined)).toBe(true);
	});

	it("passes a deterministic seed derived from the option and iteration", async () => {
		const { provider, seeds } = makeProvider();
		await new PqcFuzzer(provider).fuzzKeyGeneration({
			algorithm: "kyber-512",
			iterations: 2,
			seed: 7,
		});
		expect(seeds).toEqual([new Uint8Array([7, 0]), new Uint8Array([7, 1])]);
	});

	it("records missing keys, empty keys, and thrown errors", async () => {
		const shapes = [
			() => ({ privateKey: new Uint8Array([2]) }),
			() => ({ publicKey: new Uint8Array([1]) }),
			() => ({ publicKey: new Uint8Array(0), privateKey: new Uint8Array([2]) }),
			() => ({ publicKey: new Uint8Array([1]), privateKey: new Uint8Array(0) }),
		];
		let i = 0;
		const { provider } = makeProvider({
			keyPair: () => (shapes[i++] as () => { publicKey?: Uint8Array; privateKey?: Uint8Array })(),
		});
		const result = await new PqcFuzzer(provider).fuzzKeyGeneration({
			algorithm: "kyber-512",
			iterations: 4,
		});
		expect(result.failed).toBe(4);
		expect(result.errors.map((e) => e.error)).toEqual([
			"Invalid key pair",
			"Invalid key pair",
			"Empty key pair",
			"Empty key pair",
		]);

		const throwing = makeProvider({
			generateKeyPairThrows: (call) =>
				call === 0 ? new Error("hw") : call === 1 ? "str" : undefined,
		});
		const r2 = await new PqcFuzzer(throwing.provider).fuzzKeyGeneration({
			algorithm: "kyber-512",
			iterations: 3,
		});
		expect(r2.passed).toBe(1);
		expect(r2.errors).toEqual([
			{ iteration: 0, operation: "generateKeyPair", error: "hw" },
			{ iteration: 1, operation: "generateKeyPair", error: "str" },
		]);
	});
});

describe("PqcFuzzer.fuzzKeyEncapsulation", () => {
	it("passes when shared secrets match", async () => {
		const { provider } = makeProvider();
		const result = await new PqcFuzzer(provider).fuzzKeyEncapsulation({
			algorithm: "kyber-512",
			iterations: 3,
		});
		expect(result).toMatchObject({ iterations: 3, passed: 3, failed: 0 });
	});

	it("defaults to 1000 iterations", async () => {
		const { provider } = makeProvider();
		const result = await new PqcFuzzer(provider).fuzzKeyEncapsulation({ algorithm: "kyber-512" });
		expect(result.iterations).toBe(1000);
	});

	it("flags invalid encapsulations and mismatched secrets", async () => {
		const cases = [
			{
				encapsulate: () => ({ sharedSecret: new Uint8Array([4]) }),
				message: "Invalid encapsulation",
			},
			{
				encapsulate: () => ({ ciphertext: new Uint8Array([3]) }),
				message: "Invalid encapsulation",
			},
			{ decapsulate: () => new Uint8Array([4, 4]), message: "Shared secret mismatch" },
			{ decapsulate: () => new Uint8Array([9]), message: "Shared secret mismatch" },
		];
		for (const c of cases) {
			const { provider } = makeProvider({
				...(c.encapsulate ? { encapsulate: c.encapsulate } : {}),
				...(c.decapsulate ? { decapsulate: c.decapsulate } : {}),
			});
			const result = await new PqcFuzzer(provider).fuzzKeyEncapsulation({
				algorithm: "kyber-512",
				iterations: 1,
			});
			expect(result.failed).toBe(1);
			expect(result.errors[0]).toEqual({
				iteration: 0,
				operation: "encapsulate/decapsulate",
				error: c.message,
			});
		}
	});

	it("stringifies non-Error throwables", async () => {
		const { provider } = makeProvider({
			decapsulate: () => {
				throw "nope";
			},
		});
		const result = await new PqcFuzzer(provider).fuzzKeyEncapsulation({
			algorithm: "kyber-512",
			iterations: 1,
		});
		expect(result.errors[0]?.error).toBe("nope");
	});
});

describe("PqcFuzzer.fuzzSigning", () => {
	it("passes when signatures verify and tampered data is rejected", async () => {
		const seen: Uint8Array[] = [];
		const { provider } = makeProvider({
			sign: (data) => {
				seen.push(data);
				return { signature: new Uint8Array([5]) };
			},
			verify: (data) => {
				const original = seen[seen.length - 1];
				return original !== undefined && data.every((b, i) => b === original[i]);
			},
		});
		const result = await new PqcFuzzer(provider).fuzzSigning({
			algorithm: "dilithium-2",
			iterations: 5,
			maxInputSize: 8,
		});
		expect(result).toMatchObject({ iterations: 5, passed: 5, failed: 0 });
		expect(seen.every((d) => d.length >= 1 && d.length <= 8)).toBe(true);
	});

	it("uses the default iteration count and input bound", async () => {
		const seen: Uint8Array[] = [];
		const { provider } = makeProvider({
			sign: (data) => {
				seen.push(data);
				return { signature: new Uint8Array([5]) };
			},
			verify: (data) => {
				const original = seen[seen.length - 1];
				return original !== undefined && data.every((b, i) => b === original[i]);
			},
		});
		const result = await new PqcFuzzer(provider).fuzzSigning({ algorithm: "dilithium-2" });
		expect(result.iterations).toBe(1000);
		expect(seen.every((d) => d.length <= 1024)).toBe(true);
	});

	it("reports invalid signatures, failed verification, and accepted tampering", async () => {
		const missing = makeProvider({ sign: () => ({}) });
		const r1 = await new PqcFuzzer(missing.provider).fuzzSigning({
			algorithm: "dilithium-2",
			iterations: 1,
		});
		expect(r1.errors[0]?.error).toBe("Invalid signature");

		const empty = makeProvider({ sign: () => ({ signature: new Uint8Array(0) }) });
		const r2 = await new PqcFuzzer(empty.provider).fuzzSigning({
			algorithm: "dilithium-2",
			iterations: 1,
		});
		expect(r2.errors[0]?.error).toBe("Invalid signature");

		const rejecting = makeProvider({ verify: () => false });
		const r3 = await new PqcFuzzer(rejecting.provider).fuzzSigning({
			algorithm: "dilithium-2",
			iterations: 1,
		});
		expect(r3.errors[0]).toEqual({
			iteration: 0,
			operation: "sign/verify",
			error: "Signature verification failed",
		});

		const lax = makeProvider({ verify: () => true });
		const r4 = await new PqcFuzzer(lax.provider).fuzzSigning({
			algorithm: "dilithium-2",
			iterations: 1,
		});
		expect(r4.errors[0]?.error).toBe("Signature verification should have failed for modified data");
	});

	it("stringifies non-Error throwables from sign", async () => {
		const { provider } = makeProvider({
			signThrows: () => 42,
		});
		const result = await new PqcFuzzer(provider).fuzzSigning({
			algorithm: "dilithium-2",
			iterations: 1,
		});
		expect(result.errors[0]?.error).toBe("42");
	});
});

describe("PqcFuzzer.fuzzMalformedInputs", () => {
	it("accepts all malformed inputs and defaults to 100 iterations", async () => {
		const lengths: number[] = [];
		const { provider } = makeProvider({
			sign: (data) => {
				lengths.push(data.length);
				return { signature: new Uint8Array([5]) };
			},
		});
		const result = await new PqcFuzzer(provider).fuzzMalformedInputs({ algorithm: "dilithium-2" });
		expect(result).toMatchObject({ iterations: 100, passed: 100, failed: 0 });
		expect(lengths.slice(0, 5)).toEqual([0, 1, 1024, 1024, 1024 * 1024]);
	});

	it("counts graceful 'Invalid' errors as passed and others as failures with input preview", async () => {
		const { provider } = makeProvider({
			signThrows: (data) => {
				if (data.length === 0) {
					return new Error("Invalid input length");
				}
				if (data.length === 1) {
					return new Error("segfault");
				}
				if (data.length === 1024 && data[0] === 0) {
					return "plain string";
				}
				return undefined;
			},
		});
		const result = await new PqcFuzzer(provider).fuzzMalformedInputs({
			algorithm: "dilithium-2",
			iterations: 5,
		});
		expect(result.passed).toBe(3);
		expect(result.failed).toBe(2);
		expect(result.errors).toEqual([
			{ iteration: 1, operation: "sign (malformed input)", error: "segfault", input: [0] },
			{
				iteration: 2,
				operation: "sign (malformed input)",
				error: "plain string",
				input: new Array(16).fill(0),
			},
		]);
	});

	it("treats non-Error throwables as failures", async () => {
		const { provider } = makeProvider({ signThrows: () => "Invalid but a string" });
		const result = await new PqcFuzzer(provider).fuzzMalformedInputs({
			algorithm: "dilithium-2",
			iterations: 1,
		});
		expect(result.failed).toBe(1);
	});
});

describe("PqcFuzzer.runAllTests", () => {
	it("aggregates the four fuzzing passes", async () => {
		const seen: Uint8Array[] = [];
		const { provider } = makeProvider({
			sign: (data) => {
				seen.push(data);
				return { signature: new Uint8Array([5]) };
			},
			verify: (data) => {
				const original = seen[seen.length - 1];
				return original !== undefined && data.every((b, i) => b === original[i]);
			},
		});
		const all = await new PqcFuzzer(provider).runAllTests({
			algorithm: "dilithium-2",
			iterations: 2,
		});
		expect(all.keyGeneration.passed).toBe(2);
		expect(all.keyEncapsulation.passed).toBe(2);
		expect(all.signing.passed).toBe(2);
		expect(all.malformedInputs.passed).toBe(2);
	});
});
