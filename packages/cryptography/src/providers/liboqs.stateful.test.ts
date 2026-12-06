/**
 * SP 800-208 stateful signatures (LMS / XMSS) are verify-only.
 *
 * The native addon is replaced by a scripted module, so every path is exercised
 * without a liboqs build: key generation and signing are refused, verification
 * routes to the dedicated SigStfl instance, and a build without stateful support
 * fails closed with the reason.
 */
import { describe, expect, it, vi } from "vitest";
import {
	createLiboqsProviderFactory,
	isStatefulSignature,
	STATEFUL_SIGNATURE_ALGORITHMS,
} from "./liboqs.js";

const LMS = "lms-sha256-h5-w1";
const XMSS = "xmss-sha2-10-256";

function nativeModule(options: {
	readonly sigStfl?: (alias: string) => unknown;
	readonly statefulSupported?: (alias: string) => boolean;
}) {
	const freed: string[] = [];
	const module = {
		KEM: class {
			generateKeypair() {
				return { publicKey: new Uint8Array(1), secretKey: new Uint8Array(1) };
			}
			encapsulate() {
				return { ciphertext: new Uint8Array(1), sharedSecret: new Uint8Array(1) };
			}
			decapsulate() {
				return new Uint8Array(1);
			}
		},
		Sig: class {
			generateKeypair() {
				return { publicKey: new Uint8Array(1), secretKey: new Uint8Array(1) };
			}
			sign() {
				return new Uint8Array(1);
			}
			verify() {
				return true;
			}
		},
		getSupportedKems: () => [] as string[],
		getSupportedSignatures: () => ["LMS_SHA256_H5_W1", "XMSS-SHA2_10_256"],
		...(options.sigStfl
			? {
					SigStfl: class {
						constructor(alias: string) {
							Object.assign(this, options.sigStfl?.(alias));
						}
					},
				}
			: {}),
		...(options.statefulSupported
			? { isStatefulSignatureSupported: options.statefulSupported }
			: {}),
	};
	return { module, freed };
}

async function provider(native: ReturnType<typeof nativeModule>["module"]) {
	const factory = createLiboqsProviderFactory({ loadModule: vi.fn(async () => native as never) });
	return factory.create({ algorithms: [LMS, XMSS] as never });
}

const verifyInput = (algorithm: string) => ({
	algorithm: algorithm as never,
	data: new Uint8Array([1, 2, 3]),
	signature: new Uint8Array([4, 5]),
	publicKey: new Uint8Array([6]),
});

describe("stateful signature registry", () => {
	it("lists every LMS and XMSS parameter set as stateful", () => {
		expect(STATEFUL_SIGNATURE_ALGORITHMS.size).toBe(12);
		expect(isStatefulSignature(LMS)).toBe(true);
		expect(isStatefulSignature("ml-dsa-65")).toBe(false);
	});
});

describe("verify-only refusals", () => {
	it("refuses key generation", async () => {
		const { module } = nativeModule({ sigStfl: () => ({ verify: () => true }) });
		const pqc = await provider(module);
		await expect(pqc.generateKeyPair({ algorithm: LMS as never })).rejects.toThrow(
			`${LMS} is a stateful hash-based signature scheme (SP 800-208) and is verify-only in this platform. Key generation is refused`,
		);
	});

	it("refuses signing", async () => {
		const { module } = nativeModule({ sigStfl: () => ({ verify: () => true }) });
		const pqc = await provider(module);
		await expect(
			pqc.sign({
				algorithm: XMSS as never,
				data: new Uint8Array(1),
				privateKey: new Uint8Array(1),
			}),
		).rejects.toThrow(
			`${XMSS} is a stateful hash-based signature scheme (SP 800-208) and is verify-only in this platform. Signing is refused`,
		);
	});
});

describe("stateful verification", () => {
	it("verifies through SigStfl and frees the instance", async () => {
		const free = vi.fn();
		const verify = vi.fn(() => true);
		const { module } = nativeModule({
			sigStfl: () => ({ verify, free }),
			statefulSupported: () => true,
		});
		const pqc = await provider(module);
		await expect(pqc.verify(verifyInput(LMS))).resolves.toBe(true);
		expect(verify).toHaveBeenCalledWith(
			new Uint8Array([1, 2, 3]),
			new Uint8Array([4, 5]),
			new Uint8Array([6]),
		);
		expect(free).toHaveBeenCalledTimes(1);
	});

	it("returns false for an invalid signature from an instance with no free()", async () => {
		const { module } = nativeModule({ sigStfl: () => ({ verify: () => false }) });
		const pqc = await provider(module);
		await expect(pqc.verify(verifyInput(XMSS))).resolves.toBe(false);
	});

	it("fails closed when the addon exposes no SigStfl", async () => {
		const { module } = nativeModule({});
		const pqc = await provider(module);
		await expect(pqc.verify(verifyInput(LMS))).rejects.toThrow(
			"stateful signatures unsupported: addon exposes no SigStfl",
		);
	});

	it("fails closed when the build declines every alias", async () => {
		const { module } = nativeModule({
			sigStfl: () => ({ verify: () => true }),
			statefulSupported: () => false,
		});
		const pqc = await provider(module);
		await expect(pqc.verify(verifyInput(LMS))).rejects.toThrow(
			`stateful signature algorithm '${LMS}' is not available in this build`,
		);
		await expect(pqc.verify(verifyInput(LMS))).rejects.not.toThrow(/build:/);
	});

	it("reports the native error when the instance cannot be constructed", async () => {
		const { module } = nativeModule({
			sigStfl: () => {
				throw new Error("parameter set disabled at compile time");
			},
		});
		const pqc = await provider(module);
		await expect(pqc.verify(verifyInput(XMSS))).rejects.toThrow(
			`stateful signature algorithm '${XMSS}' is not available in this build: parameter set disabled at compile time`,
		);
	});

	it("omits a non-Error native failure from the message", async () => {
		const { module } = nativeModule({
			sigStfl: () => {
				throw "opaque native failure";
			},
		});
		const pqc = await provider(module);
		const failure = pqc.verify(verifyInput(XMSS));
		await expect(failure).rejects.toThrow(
			`stateful signature algorithm '${XMSS}' is not available in this build`,
		);
		await expect(pqc.verify(verifyInput(XMSS))).rejects.not.toThrow(/opaque/);
	});
});
