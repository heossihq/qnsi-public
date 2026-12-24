/// <reference types="vitest/globals" />

/**
 * Signature length guard in src/addon.cc: defence in depth in the binding,
 * independent of upstream liboqs fixes. Upstream liboqs has shipped verifiers
 * that read past a short signature (SLH-DSA, fixed in liboqs PR #2587; LMS
 * hss_validate_signature_init, fixed in PR #2507); the guard bounds every
 * signature to [minLengthSignature, lengthSignature] before liboqs sees it.
 *
 * Nothing here hard-codes the liboqs version or the number of enabled
 * schemes. The measured test signs with every signature scheme the linked
 * liboqs enables, so a future liboqs that adds a variable-length scheme fails
 * this test instead of rejecting genuine signatures in production.
 *
 * The out-of-bounds edge tests place the signature in the LAST bytes of a
 * WebAssembly memory. V8 follows wasm memory with an inaccessible guard
 * region, so any read past the signature faults the process (SIGBUS/SIGSEGV)
 * instead of silently returning false. Those checks therefore do not trust
 * the binding's own return value: a verifier that reads even one byte past
 * the buffer kills the child process and fails the assertion on its exit
 * status.
 */

import childProcess = require("node:child_process");
import crypto = require("node:crypto");
import fs = require("node:fs");
import path = require("node:path");

let liboqs: typeof import("./index.js");

beforeAll(async () => {
	const module = await import("./index.js");
	liboqs = module.default;
});

const packageRoot = path.resolve(__dirname, "..");

// Falcon-512 signatures span about 651 to 658 of 752 bytes, so three samples
// per scheme separate a variable-length scheme from a fixed-length one.
const SIGNATURES_PER_SCHEME = 3;

interface EdgeResult {
	readonly length: number;
	readonly verified: boolean;
}

/**
 * Verify signatures of the given lengths, each ending exactly at the wasm
 * guard region, in a child process. Returns the child's exit status, signal
 * and per-length results.
 */
function verifyAtGuardEdge(
	kind: "Sig" | "SigStfl",
	algorithm: string,
	lengths: readonly number[],
	publicKeyBase64?: string,
): { status: number | null; signal: NodeJS.Signals | null; results: EdgeResult[]; stderr: string } {
	const script = `
const binding = require(${JSON.stringify(require.resolve("node-gyp-build"))})(${JSON.stringify(packageRoot)});
const [kind, algorithm, lengthsJson, publicKeyBase64] = process.argv.slice(1);
const instance = new binding[kind](algorithm);
const publicKey = publicKeyBase64
	? Buffer.from(publicKeyBase64, "base64")
	: instance.generateKeypair().publicKey;
const results = [];
for (const length of JSON.parse(lengthsJson)) {
	const memory = new WebAssembly.Memory({ initial: 1 });
	const signature = Buffer.from(memory.buffer, memory.buffer.byteLength - length, length);
	results.push({ length, verified: instance.verify(Buffer.from("qnsi guard edge"), signature, publicKey) });
}
process.stdout.write(JSON.stringify(results));
`;
	const child = childProcess.spawnSync(
		process.execPath,
		["-e", script, kind, algorithm, JSON.stringify(lengths), publicKeyBase64 ?? ""],
		{ encoding: "utf8", timeout: 60_000 },
	);
	const stdout = child.stdout ?? "";
	return {
		status: child.status,
		signal: child.signal,
		results: stdout.length > 0 ? (JSON.parse(stdout) as EdgeResult[]) : [],
		stderr: child.stderr ?? "",
	};
}

describe("signature length guard", () => {
	it("rejects 1, 8 and 15 byte SLH-DSA signatures without liboqs reading past them", () => {
		const outcome = verifyAtGuardEdge("Sig", "SLH_DSA_PURE_SHA2_128F", [1, 8, 15]);
		expect({ status: outcome.status, signal: outcome.signal, stderr: outcome.stderr }).toEqual({
			status: 0,
			signal: null,
			stderr: "",
		});
		expect(outcome.results).toEqual([
			{ length: 1, verified: false },
			{ length: 8, verified: false },
			{ length: 15, verified: false },
		]);
	});

	it("rejects 4, 8 and 12 byte LMS signatures without liboqs reading past them", () => {
		const fixture = JSON.parse(
			fs.readFileSync(path.join(packageRoot, "test-fixtures", "lms-sha256-h5-w1.json"), "utf8"),
		) as { algorithm: string; publicKey: string; signature: string; message: string };
		expect(liboqs.isStatefulSignatureSupported(fixture.algorithm)).toBe(true);

		const outcome = verifyAtGuardEdge("SigStfl", fixture.algorithm, [4, 8, 12], fixture.publicKey);
		expect({ status: outcome.status, signal: outcome.signal, stderr: outcome.stderr }).toEqual({
			status: 0,
			signal: null,
			stderr: "",
		});
		expect(outcome.results).toEqual([
			{ length: 4, verified: false },
			{ length: 8, verified: false },
			{ length: 12, verified: false },
		]);

		// The guard must not reject the genuine fixed-length signature.
		const verifier = new liboqs.SigStfl(fixture.algorithm);
		try {
			const signature = Buffer.from(fixture.signature, "base64");
			expect(signature).toHaveLength(verifier.details().lengthSignature);
			expect(
				verifier.verify(
					Buffer.from(fixture.message, "base64"),
					signature,
					Buffer.from(fixture.publicKey, "base64"),
				),
			).toBe(true);
			expect(
				verifier.verify(
					Buffer.from(fixture.message, "base64"),
					signature.subarray(0, signature.length - 1),
					Buffer.from(fixture.publicKey, "base64"),
				),
			).toBe(false);
		} finally {
			verifier.free();
		}
	});

	it("requires the exact signature length for fixed-length schemes", () => {
		const message = Buffer.from("qnsi exact-length guard");
		for (const algorithm of ["SLH_DSA_PURE_SHA2_128F", "ML-DSA-65"]) {
			const sig = new liboqs.Sig(algorithm);
			try {
				const details = sig.details();
				expect(details.minLengthSignature).toBe(details.lengthSignature);
				const keyPair = sig.generateKeypair();
				const signature = sig.sign(message, keyPair.secretKey);
				expect(signature).toHaveLength(details.lengthSignature);
				expect(sig.verify(message, signature, keyPair.publicKey)).toBe(true);
				expect(sig.verify(message, signature.subarray(0, 8), keyPair.publicKey)).toBe(false);
				expect(
					sig.verify(message, Buffer.concat([signature, Buffer.alloc(1)]), keyPair.publicKey),
				).toBe(false);
			} finally {
				sig.free();
			}
		}
	});

	it("bounds unpadded Falcon signatures to [41, lengthSignature] and still verifies genuine ones", () => {
		const message = Buffer.from("qnsi falcon variable-length guard");
		const sig = new liboqs.Sig("Falcon-512");
		try {
			const details = sig.details();
			expect(details.minLengthSignature).toBe(41);
			const keyPair = sig.generateKeypair();
			const signature = sig.sign(message, keyPair.secretKey);
			expect(signature.length).toBeGreaterThanOrEqual(details.minLengthSignature);
			expect(signature.length).toBeLessThan(details.lengthSignature);
			expect(sig.verify(message, signature, keyPair.publicKey)).toBe(true);
		} finally {
			sig.free();
		}

		const outcome = verifyAtGuardEdge("Sig", "Falcon-512", [1, 40]);
		expect({ status: outcome.status, signal: outcome.signal }).toEqual({ status: 0, signal: null });
		expect(outcome.results).toEqual([
			{ length: 1, verified: false },
			{ length: 40, verified: false },
		]);
	});

	it("accepts every genuine signature of every enabled scheme and rejects shorter and longer ones", () => {
		// getSupportedSignatures() lists every identifier liboqs knows, including
		// schemes compiled out of this build; only enabled schemes can sign.
		const enabled = liboqs
			.getSupportedSignatures()
			.filter((algorithm) => liboqs.isSignatureAlgorithmSupported(algorithm));
		expect(enabled.length).toBeGreaterThan(0);

		const problems: string[] = [];
		const variableLength: string[] = [];
		const declaredVariableLength: string[] = [];
		for (const algorithm of enabled) {
			const sig = new liboqs.Sig(algorithm);
			try {
				const details = sig.details();
				const keyPair = sig.generateKeypair();
				// 64 bytes satisfies the ML-DSA external-mu variants, which sign a
				// 64-byte mu, and is an ordinary message for every other scheme.
				let message: Buffer = crypto.randomBytes(64);
				let signature: Buffer = Buffer.alloc(0);
				let shortest = Number.POSITIVE_INFINITY;
				for (let sample = 0; sample < SIGNATURES_PER_SCHEME; sample += 1) {
					message = crypto.randomBytes(64);
					signature = sig.sign(message, keyPair.secretKey);
					shortest = Math.min(shortest, signature.length);
					if (
						signature.length < details.minLengthSignature ||
						signature.length > details.lengthSignature
					) {
						problems.push(
							`${algorithm}: genuine ${signature.length}-byte signature outside [${details.minLengthSignature}, ${details.lengthSignature}]`,
						);
					}
					if (!sig.verify(message, signature, keyPair.publicKey)) {
						problems.push(`${algorithm}: genuine ${signature.length}-byte signature rejected`);
					}
				}
				if (shortest < details.lengthSignature) {
					variableLength.push(algorithm);
				}
				if (details.minLengthSignature < details.lengthSignature) {
					declaredVariableLength.push(algorithm);
				}

				const shorter = signature.subarray(0, details.minLengthSignature - 1);
				if (sig.verify(message, shorter, keyPair.publicKey)) {
					problems.push(
						`${algorithm}: ${shorter.length}-byte prefix of a genuine signature accepted`,
					);
				}
				const longer = Buffer.concat([
					signature,
					Buffer.alloc(details.lengthSignature + 1 - signature.length),
				]);
				if (sig.verify(message, longer, keyPair.publicKey)) {
					problems.push(
						`${algorithm}: genuine signature padded to ${longer.length} bytes accepted`,
					);
				}
			} finally {
				sig.free();
			}
		}

		expect(problems).toEqual([]);
		// The schemes the guard declares variable-length are exactly the schemes
		// measured to produce signatures shorter than lengthSignature.
		expect(variableLength).toEqual(declaredVariableLength);
	}, 900_000);

	it("accepts genuine LMS and XMSS signatures only at the parameter set's exact length", () => {
		for (const fixtureName of ["lms-sha256-h5-w1.json", "xmss-sha2-10-256.json"]) {
			const fixture = JSON.parse(
				fs.readFileSync(path.join(packageRoot, "test-fixtures", fixtureName), "utf8"),
			) as { algorithm: string; publicKey: string; signature: string; message: string };
			const verifier = new liboqs.SigStfl(fixture.algorithm);
			try {
				const message = Buffer.from(fixture.message, "base64");
				const signature = Buffer.from(fixture.signature, "base64");
				const publicKey = Buffer.from(fixture.publicKey, "base64");
				expect(signature).toHaveLength(verifier.details().lengthSignature);
				expect(verifier.verify(message, signature, publicKey)).toBe(true);
				expect(
					verifier.verify(message, signature.subarray(0, signature.length - 1), publicKey),
				).toBe(false);
				expect(
					verifier.verify(message, Buffer.concat([signature, Buffer.alloc(1)]), publicKey),
				).toBe(false);
			} finally {
				verifier.free();
			}
		}
	});
});
