/**
 * Independent FIPS 204 proof for every JWT signing path.
 *
 * QNSI tokens are signed by the noble provider (ml_dsa44/65/87) or by the native
 * liboqs provider. A signature may only carry an ML-DSA label (RFC 9964 JOSE `alg`
 * ML-DSA-44/65/87) if FIPS 204 ML-DSA executed. This suite signs a JWS signing
 * input through each provider and verifies it with node:crypto, an implementation
 * independent of both providers, using the RFC 9964 AKP JWK form of the public key
 * and the empty ML-DSA context that RFC 9964 requires for JOSE.
 *
 * Native liboqs is mandatory here: the suite throws at load time instead of
 * skipping when the addon is unavailable, matching liboqs.integration.test.ts.
 */
import { createPublicKey, verify } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PqcAlgorithm, PqcProvider } from "../provider.js";
import {
	initializeExternalPqcProvider,
	registerExternalPqcProvider,
	unregisterExternalPqcProvider,
} from "./external.js";
import {
	createLiboqsProviderFactory,
	defaultLoadModule,
	registerLiboqsProvider,
	resolveSignatureAlias,
} from "./liboqs.js";
import { createNobleProviderFactory, registerNobleProvider } from "./noble.js";

type LiboqsNativeModule = Awaited<ReturnType<typeof defaultLoadModule>> & {
	readonly isSignatureAlgorithmSupported: (algorithm: string) => boolean;
};

async function loadNativeLiboqs(): Promise<LiboqsNativeModule | null> {
	try {
		return (await defaultLoadModule("@heossihq/liboqs-native")) as LiboqsNativeModule;
	} catch {
		return null;
	}
}

const nativeLiboqs = await loadNativeLiboqs();

if (!nativeLiboqs) {
	throw new Error(
		"The required @heossihq/liboqs-native provider is unavailable; the FIPS 204 primitive proof cannot be skipped",
	);
}

const native: LiboqsNativeModule = nativeLiboqs;

/** RFC 9964 Table 1 sizes and the FIPS 204 parameter set behind each internal name. */
const ML_DSA_CASES: ReadonlyArray<{
	readonly algorithm: PqcAlgorithm;
	readonly joseAlg: "ML-DSA-44" | "ML-DSA-65" | "ML-DSA-87";
	readonly publicKeyBytes: number;
	readonly signatureBytes: number;
}> = [
	{ algorithm: "dilithium-2", joseAlg: "ML-DSA-44", publicKeyBytes: 1312, signatureBytes: 2420 },
	{ algorithm: "dilithium-3", joseAlg: "ML-DSA-65", publicKeyBytes: 1952, signatureBytes: 3309 },
	{ algorithm: "dilithium-5", joseAlg: "ML-DSA-87", publicKeyBytes: 2592, signatureBytes: 4627 },
];

function base64url(value: Uint8Array | string): string {
	return Buffer.from(value).toString("base64url");
}

/** Bytes of a JWS signing input shaped exactly as signJwt builds it: b64url(header).b64url(payload). */
function jwsSigningInput(joseAlg: string): Uint8Array {
	const header = base64url(JSON.stringify({ alg: joseAlg, typ: "JWT", kid: "fips204-proof" }));
	const payload = base64url(
		JSON.stringify({ sub: "fips204-proof", iss: "qnsi-auth-service", iat: 1_800_000_000 }),
	);
	return new TextEncoder().encode(`${header}.${payload}`);
}

function independentVerify(
	joseAlg: string,
	publicKey: Uint8Array,
	data: Uint8Array,
	signature: Uint8Array,
): boolean {
	// RFC 9964 Section 3 AKP JWK; @types/node's JsonWebKey does not declare `pub` yet.
	const jwk = { kty: "AKP", alg: joseAlg, pub: base64url(publicKey) };
	const key = createPublicKey({ key: jwk, format: "jwk" });
	return verify(null, data, key, signature);
}

describe("FIPS 204 ML-DSA is the primitive on every JWT signing path", () => {
	const providers: Record<"noble" | "liboqs", PqcProvider> = {} as Record<
		"noble" | "liboqs",
		PqcProvider
	>;

	beforeAll(async () => {
		unregisterExternalPqcProvider("noble");
		registerExternalPqcProvider(createNobleProviderFactory());
		providers.noble = await initializeExternalPqcProvider("noble", { internal: true });

		unregisterExternalPqcProvider("liboqs");
		registerExternalPqcProvider(createLiboqsProviderFactory());
		providers.liboqs = await initializeExternalPqcProvider("liboqs", { internal: true });
	});

	afterAll(() => {
		unregisterExternalPqcProvider("noble");
		registerNobleProvider();
		unregisterExternalPqcProvider("liboqs");
		registerLiboqsProvider();
	});

	it("resolves each internal ML-DSA name to exactly the FIPS 204 liboqs mechanism", () => {
		for (const { algorithm, joseAlg } of ML_DSA_CASES) {
			expect(resolveSignatureAlias(native, algorithm)).toBe(joseAlg);
		}
	});

	it("does not expose round-3 Dilithium in the installed native build", () => {
		for (const roundThree of ["Dilithium2", "Dilithium3", "Dilithium5"]) {
			expect(native.isSignatureAlgorithmSupported(roundThree)).toBe(false);
		}
	});

	for (const providerName of ["noble", "liboqs"] as const) {
		for (const { algorithm, joseAlg, publicKeyBytes, signatureBytes } of ML_DSA_CASES) {
			it(`${providerName} ${algorithm} signatures verify as ${joseAlg} with node:crypto`, async () => {
				const provider = providers[providerName];
				const data = jwsSigningInput(joseAlg);

				const { keyPair } = await provider.generateKeyPair({ algorithm });
				expect(keyPair.publicKey.length).toBe(publicKeyBytes);

				const { signature } = await provider.sign({
					algorithm,
					data,
					privateKey: keyPair.privateKey,
				});
				expect(signature.length).toBe(signatureBytes);

				expect(independentVerify(joseAlg, keyPair.publicKey, data, signature)).toBe(true);

				const tampered = Uint8Array.from(data);
				tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0x01;
				expect(independentVerify(joseAlg, keyPair.publicKey, tampered, signature)).toBe(false);
			});
		}
	}
});
