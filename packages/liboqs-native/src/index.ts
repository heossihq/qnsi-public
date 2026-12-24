/**
 * @heossihq/liboqs-native - typed loader for the liboqs N-API addon.
 *
 * The C++ addon (src/addon.cc) is compiled to a platform-specific
 * `oqs_native.node` by node-gyp and distributed via prebuildify prebuilds.
 * At runtime node-gyp-build resolves the correct prebuild (or falls back to
 * local compilation) and exposes the KEM / Sig classes plus algorithm
 * introspection helpers.
 *
 * This file is the single source of truth. tsc emits dist/index.js +
 * dist/index.d.ts from here - never hand-edit dist/.
 *
 * The package is published as CommonJS ("type": "commonjs"). With
 * verbatimModuleSyntax enabled we use TypeScript's classic CJS syntax:
 * `import x = require("...")` for values and `export = { ... }` for the
 * module shape, which produces a deterministic, tooling-friendly runtime.
 */

import path = require("node:path");
// node-gyp-build has no upstream types; describe the single call shape we use.
type NodeGypBuild = (root: string) => NativeBinding;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const nodeGypBuild: NodeGypBuild = require("node-gyp-build") as NodeGypBuild;

interface NativeBinding {
	readonly KEM: liboqs.KEMConstructor;
	readonly Sig: liboqs.SigConstructor;
	readonly SigStfl: liboqs.SigStflConstructor;
	getSupportedKems(): string[];
	getSupportedSignatures(): string[];
	getSupportedStatefulSignatures(): string[];
	isStatefulSignatureSupported(algorithm: string): boolean;
	statefulKeygenAndSignSupported(): boolean;
	isKemAlgorithmSupported(algorithm: string): boolean;
	isSignatureAlgorithmSupported(algorithm: string): boolean;
	version(): string;
	clearOpenSslErrorQueue(): void;
	hasOpenSslErrorQueueEntries(): boolean;
}

const packageRoot = path.resolve(__dirname, "..");
const binding: NativeBinding = nodeGypBuild(packageRoot);

declare namespace liboqs {
	interface KeyPair {
		readonly publicKey: Buffer;
		readonly secretKey: Buffer;
	}

	interface Encapsulation {
		readonly ciphertext: Buffer;
		readonly sharedSecret: Buffer;
	}

	/**
	 * Algorithm-detail introspection returned by KEM.details() / Sig.details().
	 * Length fields come straight from the OQS_KEM / OQS_SIG struct so callers
	 * don't have to hardcode constants per parameter set.
	 */
	interface KEMDetails {
		readonly algorithm: string;
		readonly algVersion: string;
		readonly claimedNistLevel: number;
		readonly indCca: boolean;
		readonly lengthPublicKey: number;
		readonly lengthSecretKey: number;
		readonly lengthCiphertext: number;
		readonly lengthSharedSecret: number;
		/** 0 if upstream liboqs build does not expose a derand seed length. */
		readonly lengthKeypairSeed: number;
		/** 0 if upstream liboqs build does not expose a derand encaps seed length. */
		readonly lengthEncapsSeed: number;
	}

	interface SigDetails {
		readonly algorithm: string;
		readonly algVersion: string;
		readonly claimedNistLevel: number;
		readonly eufCma: boolean;
		readonly sufCma: boolean;
		readonly sigWithCtxSupport: boolean;
		readonly lengthPublicKey: number;
		readonly lengthSecretKey: number;
		readonly lengthSignature: number;
		/**
		 * Shortest signature verify() passes to liboqs. Equal to lengthSignature
		 * for fixed-length schemes; 41 for unpadded Falcon. Shorter or longer
		 * signatures return false without reaching liboqs.
		 */
		readonly minLengthSignature: number;
	}

	interface KEM {
		generateKeypair(): KeyPair;
		/**
		 * Deterministic keypair generation from a caller-supplied seed.
		 * Seed must be exactly `details().lengthKeypairSeed` bytes. INTENDED
		 * FOR NIST ACVP TEST-VECTOR USE - production code should call
		 * generateKeypair() so randomness flows through the OpenSSL DRBG
		 * (see https://qnsi.heossi.com/trust/entropy).
		 */
		generateKeypairDerand(seed: Buffer | Uint8Array): KeyPair;
		encapsulate(publicKey: Buffer | Uint8Array): Encapsulation;
		/**
		 * Deterministic encapsulation from a caller-supplied seed.
		 * Seed must be exactly `details().lengthEncapsSeed` bytes (32 for ML-KEM).
		 * NIST ACVP TEST-VECTOR USE ONLY.
		 */
		encapsulateDerand(publicKey: Buffer | Uint8Array, seed: Buffer | Uint8Array): Encapsulation;
		decapsulate(ciphertext: Buffer | Uint8Array, secretKey: Buffer | Uint8Array): Buffer;
		details(): KEMDetails;
		free(): void;
	}

	interface KEMConstructor {
		new (algorithm: string): KEM;
	}

	interface Sig {
		generateKeypair(): KeyPair;
		sign(message: Buffer | Uint8Array, privateKey: Buffer | Uint8Array): Buffer;
		verify(
			message: Buffer | Uint8Array,
			signature: Buffer | Uint8Array,
			publicKey: Buffer | Uint8Array,
		): boolean;
		details(): SigDetails;
		free(): void;
	}

	interface SigConstructor {
		new (algorithm: string): Sig;
	}

	/**
	 * Stateful signature (LMS / XMSS, SP 800-208).
	 *
	 * Verification only. liboqs gates stateful key generation and signing behind
	 * OQS_HAZARDOUS_EXPERIMENTAL_ENABLE_SIG_STFL_KEY_SIG_GEN because index reuse
	 * breaks the scheme, and our build does not enable it. `keygenAndSignSupported`
	 * reports that honestly rather than leaving a caller to discover it at the
	 * first attempt.
	 */
	interface SigStflDetails {
		readonly name: string;
		readonly lengthPublicKey: number;
		readonly lengthSignature: number;
		readonly keygenAndSignSupported: boolean;
	}

	interface SigStfl {
		verify(message: Buffer, signature: Buffer, publicKey: Buffer): boolean;
		details(): SigStflDetails;
		free(): void;
	}

	interface SigStflConstructor {
		new (algorithm: string): SigStfl;
	}
}

const liboqs = {
	KEM: binding.KEM,
	Sig: binding.Sig,
	SigStfl: binding.SigStfl,
	getSupportedKems(): string[] {
		return binding.getSupportedKems();
	},
	getSupportedSignatures(): string[] {
		return binding.getSupportedSignatures();
	},
	getSupportedStatefulSignatures(): string[] {
		return binding.getSupportedStatefulSignatures();
	},
	isStatefulSignatureSupported(algorithm: string): boolean {
		return binding.isStatefulSignatureSupported(algorithm);
	},
	statefulKeygenAndSignSupported(): boolean {
		return binding.statefulKeygenAndSignSupported();
	},
	isKemAlgorithmSupported(algorithm: string): boolean {
		return binding.isKemAlgorithmSupported(algorithm);
	},
	isSignatureAlgorithmSupported(algorithm: string): boolean {
		return binding.isSignatureAlgorithmSupported(algorithm);
	},
	version(): string {
		return binding.version();
	},
	clearOpenSslErrorQueue(): void {
		binding.clearOpenSslErrorQueue();
	},
	hasOpenSslErrorQueueEntries(): boolean {
		return binding.hasOpenSslErrorQueueEntries();
	},
};

export = liboqs;
