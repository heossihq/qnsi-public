import type { PqcAlgorithm } from "./provider.js";

export type PqcFipsFamily =
	| "ML-KEM"
	| "ML-DSA"
	| "SLH-DSA"
	| "FN-DSA"
	| "HQC"
	| "BIKE"
	| "Classic McEliece"
	| "FrodoKEM"
	| "NTRU"
	| "NTRU-Prime"
	| "MAYO"
	| "UOV"
	| "SNOVA"
	| "MQOM"
	| "QR-UOV"
	| "SDitH";

/**
 * Maps every PQC algorithm to its standards family.
 * NIST-finalized: ML-KEM (FIPS 203), ML-DSA (FIPS 204), SLH-DSA (FIPS 205)
 * NIST-selected: HQC (selected March 2025, draft expected 2026), FN-DSA (FIPS 206, not yet published)
 * NIST Round 4: BIKE
 * ISO standards: Classic McEliece, FrodoKEM
 * Re-added: NTRU (liboqs 0.15), NTRU-Prime
 * NIST Additional Signatures Round 3 candidates: MAYO, UOV, SNOVA, MQOM, QR-UOV, SDitH
 */
const PQC_FIPS_FAMILY_BY_ALGORITHM: Partial<Record<PqcAlgorithm, PqcFipsFamily | null>> = {
	// FIPS 203 - ML-KEM
	"kyber-512": "ML-KEM",
	"kyber-768": "ML-KEM",
	"kyber-1024": "ML-KEM",
	// FIPS 204 - ML-DSA
	"dilithium-2": "ML-DSA",
	"dilithium-3": "ML-DSA",
	"dilithium-5": "ML-DSA",
	// FIPS 205 - SLH-DSA
	"sphincs-sha2-128f-simple": "SLH-DSA",
	"sphincs-sha2-128s-simple": "SLH-DSA",
	"sphincs-sha2-192f-simple": "SLH-DSA",
	"sphincs-sha2-192s-simple": "SLH-DSA",
	"sphincs-sha2-256f-simple": "SLH-DSA",
	"sphincs-sha2-256s-simple": "SLH-DSA",
	"sphincs-shake-128f-simple": "SLH-DSA",
	"sphincs-shake-128s-simple": "SLH-DSA",
	"sphincs-shake-192f-simple": "SLH-DSA",
	"sphincs-shake-192s-simple": "SLH-DSA",
	"sphincs-shake-256f-simple": "SLH-DSA",
	"sphincs-shake-256s-simple": "SLH-DSA",
	// FN-DSA (FIPS 206 - Initial Public Draft)
	"falcon-512": "FN-DSA",
	"falcon-1024": "FN-DSA",
	// HQC (NIST selected March 2025)
	"hqc-128": "HQC",
	"hqc-192": "HQC",
	"hqc-256": "HQC",
	// BIKE (NIST Round 4)
	"bike-l1": "BIKE",
	"bike-l3": "BIKE",
	"bike-l5": "BIKE",
	// FrodoKEM (ISO standard)
	"frodokem-640-aes": "FrodoKEM",
	"frodokem-640-shake": "FrodoKEM",
	"frodokem-976-aes": "FrodoKEM",
	"frodokem-976-shake": "FrodoKEM",
	"frodokem-1344-aes": "FrodoKEM",
	"frodokem-1344-shake": "FrodoKEM",
	// NTRU (lattice-based, re-added in liboqs 0.15)
	"ntru-hps-2048-509": "NTRU",
	"ntru-hps-2048-677": "NTRU",
	"ntru-hps-4096-821": "NTRU",
	"ntru-hps-4096-1229": "NTRU",
	"ntru-hrss-701": "NTRU",
	"ntru-hrss-1373": "NTRU",
	// NTRU-Prime
	sntrup761: "NTRU-Prime",
	// MAYO (NIST Additional Signatures Round 2)
	"mayo-1": "MAYO",
	"mayo-2": "MAYO",
	"mayo-3": "MAYO",
	"mayo-5": "MAYO",
	// CROSS removed by HEOSSI product decision (2026-11-04); see provider.ts.
	// UOV (NIST Additional Signatures Round 2)
	"ov-Is": "UOV",
	"ov-Ip": "UOV",
	"ov-III": "UOV",
	"ov-V": "UOV",
	"ov-Is-pkc": "UOV",
	"ov-Ip-pkc": "UOV",
	"ov-III-pkc": "UOV",
	"ov-V-pkc": "UOV",
	"ov-Is-pkc-skc": "UOV",
	"ov-Ip-pkc-skc": "UOV",
	"ov-III-pkc-skc": "UOV",
	"ov-V-pkc-skc": "UOV",
	// SNOVA (NIST Additional Signatures Round 3; round-3 parameter sets since liboqs 0.17.0)
	"snova-i-k": "SNOVA",
	"snova-i-k-aes": "SNOVA",
	"snova-i-b": "SNOVA",
	"snova-i-b-aes": "SNOVA",
	"snova-i-s": "SNOVA",
	"snova-i-s-aes": "SNOVA",
	"snova-iii-k": "SNOVA",
	"snova-iii-k-aes": "SNOVA",
	"snova-iii-b": "SNOVA",
	"snova-iii-b-aes": "SNOVA",
	"snova-iii-s": "SNOVA",
	"snova-iii-s-aes": "SNOVA",
	"snova-v-k": "SNOVA",
	"snova-v-k-aes": "SNOVA",
	"snova-v-b": "SNOVA",
	"snova-v-b-aes": "SNOVA",
	"snova-v-s": "SNOVA",
	"snova-v-s-aes": "SNOVA",
	// MQOM (NIST Additional Signatures Round 3 candidate, draft)
	"mqom3-cat1-gf16-fast-ct": "MQOM",
	"mqom3-cat1-gf16-fast-ot": "MQOM",
	"mqom3-cat1-gf16-short-ct": "MQOM",
	"mqom3-cat1-gf16-short-ot": "MQOM",
	"mqom3-cat1-gf2-shorter-ct": "MQOM",
	"mqom3-cat1-gf2-shorter-ot": "MQOM",
	"mqom3-cat3-gf16-fast-ct": "MQOM",
	"mqom3-cat3-gf16-fast-ot": "MQOM",
	"mqom3-cat3-gf16-short-ct": "MQOM",
	"mqom3-cat3-gf16-short-ot": "MQOM",
	"mqom3-cat3-gf2-shorter-ct": "MQOM",
	"mqom3-cat3-gf2-shorter-ot": "MQOM",
	"mqom3-cat5-gf16-fast-ct": "MQOM",
	"mqom3-cat5-gf16-fast-ot": "MQOM",
	"mqom3-cat5-gf16-short-ct": "MQOM",
	"mqom3-cat5-gf16-short-ot": "MQOM",
	"mqom3-cat5-gf2-shorter-ct": "MQOM",
	"mqom3-cat5-gf2-shorter-ot": "MQOM",
	// QR-UOV and SDitH (NIST Additional Signatures Round 3 candidates, draft)
	"qruov-1q7l10-aes": "QR-UOV",
	"qruov-1q7l10-shake": "QR-UOV",
	"qruov-1q31l3-aes": "QR-UOV",
	"qruov-1q31l3-shake": "QR-UOV",
	"qruov-1q31l10-aes": "QR-UOV",
	"qruov-1q31l10-shake": "QR-UOV",
	"qruov-1q127l3-aes": "QR-UOV",
	"qruov-1q127l3-shake": "QR-UOV",
	"qruov-1q127l10-aes": "QR-UOV",
	"qruov-1q127l10-shake": "QR-UOV",
	"qruov-3q7l10-aes": "QR-UOV",
	"qruov-3q7l10-shake": "QR-UOV",
	"qruov-3q31l3-aes": "QR-UOV",
	"qruov-3q31l3-shake": "QR-UOV",
	"qruov-3q31l10-aes": "QR-UOV",
	"qruov-3q31l10-shake": "QR-UOV",
	"qruov-3q127l3-aes": "QR-UOV",
	"qruov-3q127l3-shake": "QR-UOV",
	"qruov-3q127l10-aes": "QR-UOV",
	"qruov-3q127l10-shake": "QR-UOV",
	"qruov-5q7l10-aes": "QR-UOV",
	"qruov-5q7l10-shake": "QR-UOV",
	"qruov-5q31l3-aes": "QR-UOV",
	"qruov-5q31l3-shake": "QR-UOV",
	"qruov-5q31l10-aes": "QR-UOV",
	"qruov-5q31l10-shake": "QR-UOV",
	"qruov-5q127l3-aes": "QR-UOV",
	"qruov-5q127l3-shake": "QR-UOV",
	"qruov-5q127l10-aes": "QR-UOV",
	"qruov-5q127l10-shake": "QR-UOV",
	"sdith3-l1-gf2-short": "SDitH",
	"sdith3-l1-gf2-short-cipherpow": "SDitH",
	"sdith3-l1-gf2-fast": "SDitH",
	"sdith3-l1-gf2-fast-cipherpow": "SDitH",
	"sdith3-l3-gf2-short": "SDitH",
	"sdith3-l3-gf2-short-cipherpow": "SDitH",
	"sdith3-l3-gf2-fast": "SDitH",
	"sdith3-l3-gf2-fast-cipherpow": "SDitH",
	"sdith3-l5-gf2-short": "SDitH",
	"sdith3-l5-gf2-short-cipherpow": "SDitH",
	"sdith3-l5-gf2-fast": "SDitH",
	"sdith3-l5-gf2-fast-cipherpow": "SDitH",
};

/**
 * Comprehensive mapping from internal algorithm names to NIST/standards display labels.
 * This is the canonical source of truth for algorithm naming across the entire platform.
 * All SDKs, APIs, and UI components should use these labels for auditor-facing output.
 *
 * Naming conventions:
 * - NIST-finalized: Use FIPS standard names (ML-KEM-512, ML-DSA-44, SLH-DSA-SHAKE-128f)
 * - NIST-selected/draft: Use expected standard names (FN-DSA-512, HQC-128)
 * - ISO standards: Use ISO-recognized names (Classic-McEliece-348864, FrodoKEM-640-AES)
 * - NIST candidates: Use submission names (BIKE-L1, MAYO-1, SNOVA-I-K)
 * - Re-added: Use original names (NTRU-HPS-2048-509, sntrup761)
 */
const PQC_FIPS_LABEL_BY_ALGORITHM: Partial<Record<PqcAlgorithm, string>> = {
	// FIPS 203 - ML-KEM
	"kyber-512": "ML-KEM-512",
	"kyber-768": "ML-KEM-768",
	"kyber-1024": "ML-KEM-1024",
	// FIPS 204 - ML-DSA
	"dilithium-2": "ML-DSA-44",
	"dilithium-3": "ML-DSA-65",
	"dilithium-5": "ML-DSA-87",
	// FIPS 205 - SLH-DSA (SHA-2 variants)
	"sphincs-sha2-128f-simple": "SLH-DSA-SHA2-128f",
	"sphincs-sha2-128s-simple": "SLH-DSA-SHA2-128s",
	"sphincs-sha2-192f-simple": "SLH-DSA-SHA2-192f",
	"sphincs-sha2-192s-simple": "SLH-DSA-SHA2-192s",
	"sphincs-sha2-256f-simple": "SLH-DSA-SHA2-256f",
	"sphincs-sha2-256s-simple": "SLH-DSA-SHA2-256s",
	// FIPS 205 - SLH-DSA (SHAKE variants)
	"sphincs-shake-128f-simple": "SLH-DSA-SHAKE-128f",
	"sphincs-shake-128s-simple": "SLH-DSA-SHAKE-128s",
	"sphincs-shake-192f-simple": "SLH-DSA-SHAKE-192f",
	"sphincs-shake-192s-simple": "SLH-DSA-SHAKE-192s",
	"sphincs-shake-256f-simple": "SLH-DSA-SHAKE-256f",
	"sphincs-shake-256s-simple": "SLH-DSA-SHAKE-256s",
	// FN-DSA (FIPS 206, not yet published)
	"falcon-512": "FN-DSA-512",
	"falcon-1024": "FN-DSA-1024",
	// HQC (NIST selected March 2025)
	"hqc-128": "HQC-128",
	"hqc-192": "HQC-192",
	"hqc-256": "HQC-256",
	// BIKE (NIST Round 4)
	"bike-l1": "BIKE-L1",
	"bike-l3": "BIKE-L3",
	"bike-l5": "BIKE-L5",
	// FrodoKEM (ISO standard)
	"frodokem-640-aes": "FrodoKEM-640-AES",
	"frodokem-640-shake": "FrodoKEM-640-SHAKE",
	"frodokem-976-aes": "FrodoKEM-976-AES",
	"frodokem-976-shake": "FrodoKEM-976-SHAKE",
	"frodokem-1344-aes": "FrodoKEM-1344-AES",
	"frodokem-1344-shake": "FrodoKEM-1344-SHAKE",
	// NTRU (lattice-based, re-added in liboqs 0.15)
	"ntru-hps-2048-509": "NTRU-HPS-2048-509",
	"ntru-hps-2048-677": "NTRU-HPS-2048-677",
	"ntru-hps-4096-821": "NTRU-HPS-4096-821",
	"ntru-hps-4096-1229": "NTRU-HPS-4096-1229",
	"ntru-hrss-701": "NTRU-HRSS-701",
	"ntru-hrss-1373": "NTRU-HRSS-1373",
	// NTRU-Prime
	sntrup761: "sntrup761",
	// MAYO (NIST Additional Signatures Round 2)
	"mayo-1": "MAYO-1",
	"mayo-2": "MAYO-2",
	"mayo-3": "MAYO-3",
	"mayo-5": "MAYO-5",
	// CROSS removed by HEOSSI product decision (2026-11-04); see provider.ts.
	// UOV (NIST Additional Signatures Round 2)
	"ov-Is": "UOV-Is",
	"ov-Ip": "UOV-Ip",
	"ov-III": "UOV-III",
	"ov-V": "UOV-V",
	"ov-Is-pkc": "UOV-Is-pkc",
	"ov-Ip-pkc": "UOV-Ip-pkc",
	"ov-III-pkc": "UOV-III-pkc",
	"ov-V-pkc": "UOV-V-pkc",
	"ov-Is-pkc-skc": "UOV-Is-pkc-skc",
	"ov-Ip-pkc-skc": "UOV-Ip-pkc-skc",
	"ov-III-pkc-skc": "UOV-III-pkc-skc",
	"ov-V-pkc-skc": "UOV-V-pkc-skc",
	// SNOVA (NIST Additional Signatures Round 3; round-3 parameter sets since liboqs 0.17.0)
	"snova-i-k": "SNOVA-I-K",
	"snova-i-k-aes": "SNOVA-I-K-AES",
	"snova-i-b": "SNOVA-I-B",
	"snova-i-b-aes": "SNOVA-I-B-AES",
	"snova-i-s": "SNOVA-I-S",
	"snova-i-s-aes": "SNOVA-I-S-AES",
	"snova-iii-k": "SNOVA-III-K",
	"snova-iii-k-aes": "SNOVA-III-K-AES",
	"snova-iii-b": "SNOVA-III-B",
	"snova-iii-b-aes": "SNOVA-III-B-AES",
	"snova-iii-s": "SNOVA-III-S",
	"snova-iii-s-aes": "SNOVA-III-S-AES",
	"snova-v-k": "SNOVA-V-K",
	"snova-v-k-aes": "SNOVA-V-K-AES",
	"snova-v-b": "SNOVA-V-B",
	"snova-v-b-aes": "SNOVA-V-B-AES",
	"snova-v-s": "SNOVA-V-S",
	"snova-v-s-aes": "SNOVA-V-S-AES",
	// MQOM (draft; submission parameter-set names)
	"mqom3-cat1-gf16-fast-ct": "MQOM3-cat1-gf16-fast-ct",
	"mqom3-cat1-gf16-fast-ot": "MQOM3-cat1-gf16-fast-ot",
	"mqom3-cat1-gf16-short-ct": "MQOM3-cat1-gf16-short-ct",
	"mqom3-cat1-gf16-short-ot": "MQOM3-cat1-gf16-short-ot",
	"mqom3-cat1-gf2-shorter-ct": "MQOM3-cat1-gf2-shorter-ct",
	"mqom3-cat1-gf2-shorter-ot": "MQOM3-cat1-gf2-shorter-ot",
	"mqom3-cat3-gf16-fast-ct": "MQOM3-cat3-gf16-fast-ct",
	"mqom3-cat3-gf16-fast-ot": "MQOM3-cat3-gf16-fast-ot",
	"mqom3-cat3-gf16-short-ct": "MQOM3-cat3-gf16-short-ct",
	"mqom3-cat3-gf16-short-ot": "MQOM3-cat3-gf16-short-ot",
	"mqom3-cat3-gf2-shorter-ct": "MQOM3-cat3-gf2-shorter-ct",
	"mqom3-cat3-gf2-shorter-ot": "MQOM3-cat3-gf2-shorter-ot",
	"mqom3-cat5-gf16-fast-ct": "MQOM3-cat5-gf16-fast-ct",
	"mqom3-cat5-gf16-fast-ot": "MQOM3-cat5-gf16-fast-ot",
	"mqom3-cat5-gf16-short-ct": "MQOM3-cat5-gf16-short-ct",
	"mqom3-cat5-gf16-short-ot": "MQOM3-cat5-gf16-short-ot",
	"mqom3-cat5-gf2-shorter-ct": "MQOM3-cat5-gf2-shorter-ct",
	"mqom3-cat5-gf2-shorter-ot": "MQOM3-cat5-gf2-shorter-ot",
	"qruov-1q7l10-aes": "QRUOV-1q7L10-aes",
	"qruov-1q7l10-shake": "QRUOV-1q7L10-shake",
	"qruov-1q31l3-aes": "QRUOV-1q31L3-aes",
	"qruov-1q31l3-shake": "QRUOV-1q31L3-shake",
	"qruov-1q31l10-aes": "QRUOV-1q31L10-aes",
	"qruov-1q31l10-shake": "QRUOV-1q31L10-shake",
	"qruov-1q127l3-aes": "QRUOV-1q127L3-aes",
	"qruov-1q127l3-shake": "QRUOV-1q127L3-shake",
	"qruov-1q127l10-aes": "QRUOV-1q127L10-aes",
	"qruov-1q127l10-shake": "QRUOV-1q127L10-shake",
	"qruov-3q7l10-aes": "QRUOV-3q7L10-aes",
	"qruov-3q7l10-shake": "QRUOV-3q7L10-shake",
	"qruov-3q31l3-aes": "QRUOV-3q31L3-aes",
	"qruov-3q31l3-shake": "QRUOV-3q31L3-shake",
	"qruov-3q31l10-aes": "QRUOV-3q31L10-aes",
	"qruov-3q31l10-shake": "QRUOV-3q31L10-shake",
	"qruov-3q127l3-aes": "QRUOV-3q127L3-aes",
	"qruov-3q127l3-shake": "QRUOV-3q127L3-shake",
	"qruov-3q127l10-aes": "QRUOV-3q127L10-aes",
	"qruov-3q127l10-shake": "QRUOV-3q127L10-shake",
	"qruov-5q7l10-aes": "QRUOV-5q7L10-aes",
	"qruov-5q7l10-shake": "QRUOV-5q7L10-shake",
	"qruov-5q31l3-aes": "QRUOV-5q31L3-aes",
	"qruov-5q31l3-shake": "QRUOV-5q31L3-shake",
	"qruov-5q31l10-aes": "QRUOV-5q31L10-aes",
	"qruov-5q31l10-shake": "QRUOV-5q31L10-shake",
	"qruov-5q127l3-aes": "QRUOV-5q127L3-aes",
	"qruov-5q127l3-shake": "QRUOV-5q127L3-shake",
	"qruov-5q127l10-aes": "QRUOV-5q127L10-aes",
	"qruov-5q127l10-shake": "QRUOV-5q127L10-shake",
	"sdith3-l1-gf2-short": "SDitH3-L1-gf2-short",
	"sdith3-l1-gf2-short-cipherpow": "SDitH3-L1-gf2-short-cipherpow",
	"sdith3-l1-gf2-fast": "SDitH3-L1-gf2-fast",
	"sdith3-l1-gf2-fast-cipherpow": "SDitH3-L1-gf2-fast-cipherpow",
	"sdith3-l3-gf2-short": "SDitH3-L3-gf2-short",
	"sdith3-l3-gf2-short-cipherpow": "SDitH3-L3-gf2-short-cipherpow",
	"sdith3-l3-gf2-fast": "SDitH3-L3-gf2-fast",
	"sdith3-l3-gf2-fast-cipherpow": "SDitH3-L3-gf2-fast-cipherpow",
	"sdith3-l5-gf2-short": "SDitH3-L5-gf2-short",
	"sdith3-l5-gf2-short-cipherpow": "SDitH3-L5-gf2-short-cipherpow",
	"sdith3-l5-gf2-fast": "SDitH3-L5-gf2-fast",
	"sdith3-l5-gf2-fast-cipherpow": "SDitH3-L5-gf2-fast-cipherpow",
};

/**
 * Comprehensive mapping from internal algorithm names to NIST/standards display names.
 * Exported as the canonical reference for all SDKs and services.
 * NIST display-name labels for every PqcAlgorithm identifier: the 69 offered algorithms
 * plus the three disabled HQC identifiers, which are labelled only so a refusal can name them.
 */
export const ALGORITHM_NIST_NAMES: Readonly<Record<string, string>> =
	PQC_FIPS_LABEL_BY_ALGORITHM as Record<string, string>;

export function getPqcFipsFamily(algorithm: PqcAlgorithm): PqcFipsFamily | null {
	return PQC_FIPS_FAMILY_BY_ALGORITHM[algorithm] ?? null;
}

export function getPqcFipsLabel(algorithm: PqcAlgorithm): string | null {
	return PQC_FIPS_LABEL_BY_ALGORITHM[algorithm] ?? null;
}

export function formatPqcAlgorithmForTelemetry(algorithm: PqcAlgorithm): string {
	return getPqcFipsLabel(algorithm) ?? algorithm;
}

/**
 * Convert internal algorithm name to NIST/standards display name.
 * Returns the original name if no mapping exists.
 */
export function toNistAlgorithmName(algorithm: string): string {
	return ALGORITHM_NIST_NAMES[algorithm] ?? algorithm;
}
