/**
 * All PQC algorithms supported by QNSP via liboqs.
 * Includes NIST FIPS standards (ML-KEM, ML-DSA, SLH-DSA) and additional candidates.
 * Tier-based algorithm enforcement is handled by TenantCryptoPolicyClient.
 */
export type PqcAlgorithm =
	// FIPS 203 - ML-KEM (formerly Kyber)
	| "kyber-512"
	| "kyber-768"
	| "kyber-1024"
	// FIPS 204 - ML-DSA (formerly Dilithium)
	| "dilithium-2"
	| "dilithium-3"
	| "dilithium-5"
	// FIPS 205 - SLH-DSA (formerly SPHINCS+)
	| "sphincs-sha2-128f-simple"
	| "sphincs-sha2-128s-simple"
	| "sphincs-sha2-192f-simple"
	| "sphincs-sha2-192s-simple"
	| "sphincs-sha2-256f-simple"
	| "sphincs-sha2-256s-simple"
	| "sphincs-shake-128f-simple"
	| "sphincs-shake-128s-simple"
	| "sphincs-shake-192f-simple"
	| "sphincs-shake-192s-simple"
	| "sphincs-shake-256f-simple"
	| "sphincs-shake-256s-simple"
	// Falcon (NIST selected, awaiting FIPS)
	| "falcon-512"
	| "falcon-1024"
	// NIST Round 4 KEMs
	| "bike-l1"
	| "bike-l3"
	| "bike-l5"
	| "hqc-128"
	| "hqc-192"
	| "hqc-256"
	// FrodoKEM (ISO standard)
	| "frodokem-640-aes"
	| "frodokem-640-shake"
	| "frodokem-976-aes"
	| "frodokem-976-shake"
	| "frodokem-1344-aes"
	| "frodokem-1344-shake"
	// NTRU (lattice-based KEM, re-added in liboqs 0.15)
	| "ntru-hps-2048-509"
	| "ntru-hps-2048-677"
	| "ntru-hps-4096-821"
	| "ntru-hps-4096-1229"
	| "ntru-hrss-701"
	| "ntru-hrss-1373"
	// NTRU-Prime (lattice-based KEM)
	| "sntrup761"
	// NIST Additional Signature Round 2
	| "mayo-1"
	| "mayo-2"
	| "mayo-3"
	| "mayo-5"
	// CROSS removed by HEOSSI product decision (2026-11-04): QNSI has no external
	// tenants requiring it. CROSS is an active NIST Post-Quantum Additional Digital
	// Signature Schemes (onramp) Round 2 candidate (code-based, NIST IR 8528); it is
	// not NIST-standardized and was never a QNSI default or an enforced tier
	// algorithm. QNSI chooses not to carry a pre-standard onramp candidate.
	// Source: https://csrc.nist.gov/projects/pqc-dig-sig/round-2-additional-signatures
	// (verified 2026-11-05). Unknown/removed names now fail closed everywhere.
	// UOV (Unbalanced Oil and Vinegar, NIST Additional Signatures Round 2)
	| "ov-Is"
	| "ov-Ip"
	| "ov-III"
	| "ov-V"
	| "ov-Is-pkc"
	| "ov-Ip-pkc"
	| "ov-III-pkc"
	| "ov-V-pkc"
	| "ov-Is-pkc-skc"
	| "ov-Ip-pkc-skc"
	| "ov-III-pkc-skc"
	| "ov-V-pkc-skc"
	// SNOVA (NIST Additional Signatures Round 3; round-3 parameter sets since liboqs 0.17.0)
	| "snova-i-k"
	| "snova-i-k-aes"
	| "snova-i-b"
	| "snova-i-b-aes"
	| "snova-i-s"
	| "snova-i-s-aes"
	| "snova-iii-k"
	| "snova-iii-k-aes"
	| "snova-iii-b"
	| "snova-iii-b-aes"
	| "snova-iii-s"
	| "snova-iii-s-aes"
	| "snova-v-k"
	| "snova-v-k-aes"
	| "snova-v-b"
	| "snova-v-b-aes"
	| "snova-v-s"
	| "snova-v-s-aes"
	// MQOM (NIST Additional Digital Signature Schemes Round 3 candidate, draft).
	// Extended pool only; requires a time-bounded DraftOptIn; never a default and
	// never satisfies the standardized pool. MQOM v3 sets, available in the pinned
	// liboqs 0.17.0 build. See algorithm-lifecycle.ts for the dated NIST sources.
	| "mqom3-cat1-gf16-fast-ct"
	| "mqom3-cat1-gf16-fast-ot"
	| "mqom3-cat1-gf16-short-ct"
	| "mqom3-cat1-gf16-short-ot"
	| "mqom3-cat1-gf2-shorter-ct"
	| "mqom3-cat1-gf2-shorter-ot"
	| "mqom3-cat3-gf16-fast-ct"
	| "mqom3-cat3-gf16-fast-ot"
	| "mqom3-cat3-gf16-short-ct"
	| "mqom3-cat3-gf16-short-ot"
	| "mqom3-cat3-gf2-shorter-ct"
	| "mqom3-cat3-gf2-shorter-ot"
	| "mqom3-cat5-gf16-fast-ct"
	| "mqom3-cat5-gf16-fast-ot"
	| "mqom3-cat5-gf16-short-ct"
	| "mqom3-cat5-gf16-short-ot"
	| "mqom3-cat5-gf2-shorter-ct"
	| "mqom3-cat5-gf2-shorter-ot"
	// QR-UOV and SDitH (NIST Additional Digital Signature Schemes Round 3 candidates,
	// draft). Same posture as MQOM; see algorithm-lifecycle.ts for the dated sources.
	| "qruov-1q7l10-aes"
	| "qruov-1q7l10-shake"
	| "qruov-1q31l3-aes"
	| "qruov-1q31l3-shake"
	| "qruov-1q31l10-aes"
	| "qruov-1q31l10-shake"
	| "qruov-1q127l3-aes"
	| "qruov-1q127l3-shake"
	| "qruov-1q127l10-aes"
	| "qruov-1q127l10-shake"
	| "qruov-3q7l10-aes"
	| "qruov-3q7l10-shake"
	| "qruov-3q31l3-aes"
	| "qruov-3q31l3-shake"
	| "qruov-3q31l10-aes"
	| "qruov-3q31l10-shake"
	| "qruov-3q127l3-aes"
	| "qruov-3q127l3-shake"
	| "qruov-3q127l10-aes"
	| "qruov-3q127l10-shake"
	| "qruov-5q7l10-aes"
	| "qruov-5q7l10-shake"
	| "qruov-5q31l3-aes"
	| "qruov-5q31l3-shake"
	| "qruov-5q31l10-aes"
	| "qruov-5q31l10-shake"
	| "qruov-5q127l3-aes"
	| "qruov-5q127l3-shake"
	| "qruov-5q127l10-aes"
	| "qruov-5q127l10-shake"
	| "sdith3-l1-gf2-short"
	| "sdith3-l1-gf2-short-cipherpow"
	| "sdith3-l1-gf2-fast"
	| "sdith3-l1-gf2-fast-cipherpow"
	| "sdith3-l3-gf2-short"
	| "sdith3-l3-gf2-short-cipherpow"
	| "sdith3-l3-gf2-fast"
	| "sdith3-l3-gf2-fast-cipherpow"
	| "sdith3-l5-gf2-short"
	| "sdith3-l5-gf2-short-cipherpow"
	| "sdith3-l5-gf2-fast"
	| "sdith3-l5-gf2-fast-cipherpow"
	// SP 800-208 stateful hash-based signatures (LMS / XMSS).
	// Verification only: liboqs gates stateful signing behind a flag it calls
	// hazardous, because index reuse breaks the scheme, and no durable signing
	// state exists in the platform yet.
	| "lms-sha256-h5-w1"
	| "lms-sha256-h5-w8"
	| "lms-sha256-h10-w8"
	| "lms-sha256-h15-w8"
	| "lms-sha256-h20-w8"
	| "lms-sha256-h25-w8"
	| "xmss-sha2-10-192"
	| "xmss-sha2-16-192"
	| "xmss-sha2-20-192"
	| "xmss-sha2-10-256"
	| "xmss-sha2-16-256"
	| "xmss-sha2-20-256";

/**
 * Raised when a PQC algorithm is known to the registry but cannot be used by
 * the loaded provider image (not enabled for the provider, or none of its
 * native aliases is supported by the linked library). Callers map this to a
 * capability failure without matching on message text.
 */
export class PqcAlgorithmUnavailableError extends Error {
	readonly algorithm: string;

	constructor(algorithm: string, message: string) {
		super(message);
		this.name = "PqcAlgorithmUnavailableError";
		this.algorithm = algorithm;
	}
}

export interface GenerateKeyPairOptions {
	readonly algorithm: PqcAlgorithm;
	readonly seed?: Uint8Array;
}

export interface EncapsulateOptions {
	readonly algorithm: PqcAlgorithm;
	readonly publicKey: Uint8Array;
}

export interface DecapsulateOptions {
	readonly algorithm: PqcAlgorithm;
	readonly privateKey: Uint8Array;
	readonly ciphertext: Uint8Array;
}

export interface SignOptions {
	readonly algorithm: PqcAlgorithm;
	readonly data: Uint8Array;
	readonly privateKey: Uint8Array;
}

export interface VerifyOptions {
	readonly algorithm: PqcAlgorithm;
	readonly data: Uint8Array;
	readonly signature: Uint8Array;
	readonly publicKey: Uint8Array;
}

export interface PqcKeyPair {
	readonly publicKey: Uint8Array;
	readonly privateKey: Uint8Array;
	readonly algorithm: PqcAlgorithm;
}

export interface EncapsulationResult {
	readonly ciphertext: Uint8Array;
	readonly sharedSecret: Uint8Array;
}

export interface SignatureResult {
	readonly signature: Uint8Array;
	readonly algorithm: PqcAlgorithm;
}

export interface HashResult {
	readonly digest: Uint8Array;
	readonly algorithm: string;
}

export interface PqcProvider {
	readonly name: string;
	generateKeyPair(options: GenerateKeyPairOptions): Promise<{ keyPair: PqcKeyPair }>;
	encapsulate(options: EncapsulateOptions): Promise<EncapsulationResult>;
	decapsulate(options: DecapsulateOptions): Promise<Uint8Array>;
	sign(options: SignOptions): Promise<SignatureResult>;
	verify(options: VerifyOptions): Promise<boolean>;
	hash(data: Uint8Array, algorithm?: string): Promise<HashResult>;
}

export interface PqcProviderMetadata {
	readonly version?: string;
	readonly supportedAlgorithms?: readonly PqcAlgorithm[];
	readonly implementation?: string;
}

interface RegisteredPqcProvider {
	readonly provider: PqcProvider;
	readonly metadata?: PqcProviderMetadata;
	readonly registeredAt: Date;
}

const providers = new Map<string, RegisteredPqcProvider>();

export function registerPqcProvider(
	name: string,
	provider: PqcProvider,
	metadata?: PqcProviderMetadata,
): void {
	const entry: RegisteredPqcProvider = {
		provider,
		registeredAt: new Date(),
		...(metadata ? { metadata } : {}),
	};

	providers.set(name, entry);
}

export function unregisterPqcProvider(name: string): void {
	providers.delete(name);
}

export function getPqcProvider(name: string): PqcProvider {
	const entry = providers.get(name);

	if (!entry) {
		throw new Error(`PQC provider '${name}' is not registered`);
	}

	return entry.provider;
}

export function listPqcProviders(): ReadonlyArray<string> {
	return Array.from(providers.keys());
}

export interface ResolvedPqcProvider {
	readonly name: string;
	readonly provider: PqcProvider;
	readonly registeredAt: Date;
	readonly metadata?: PqcProviderMetadata;
}

export function resolvePqcProvider(preferred: readonly string[]): ResolvedPqcProvider {
	const preference = preferred.length > 0 ? preferred : listPqcProviders();

	if (preference.length === 0) {
		throw new Error("No PQC providers are registered");
	}

	const missing: string[] = [];

	for (const name of preference) {
		const trimmed = name.trim();
		if (!trimmed) {
			continue;
		}

		const entry = providers.get(trimmed);
		if (entry) {
			const resolved: ResolvedPqcProvider = {
				name: trimmed,
				provider: entry.provider,
				registeredAt: entry.registeredAt,
				...(entry.metadata ? { metadata: entry.metadata } : {}),
			};

			return resolved;
		}

		missing.push(trimmed);
	}

	const available = listPqcProviders();
	throw new Error(
		`Preferred PQC providers [${missing.join(
			", ",
		)}] are not registered. Available providers: ${available.join(", ")}`,
	);
}

export function getPqcProviderMetadata(name: string): PqcProviderMetadata | undefined {
	return providers.get(name)?.metadata;
}
