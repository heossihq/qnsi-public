import { createHash } from "node:crypto";
import { createRequire } from "node:module";

import { z } from "zod";

import type {
	DecapsulateOptions,
	EncapsulateOptions,
	EncapsulationResult,
	GenerateKeyPairOptions,
	HashResult,
	PqcAlgorithm,
	PqcKeyPair,
	PqcProvider,
	SignatureResult,
	SignOptions,
	VerifyOptions,
} from "../provider.js";
import { PqcAlgorithmUnavailableError } from "../provider.js";
import {
	type ExternalPqcProviderFactory,
	type ExternalPqcProviderInitOptions,
	registerExternalPqcProvider,
} from "./external.js";

const DEFAULT_MODULE_ID = "@heossihq/liboqs-native";
const DEFAULT_HASH_ALGORITHM = "sha3-256";

const require = createRequire(import.meta.url);
const runtimeImport = new Function("modulePath", "return import(modulePath);") as (
	modulePath: string,
) => Promise<{ default?: LiboqsModule } | LiboqsModule>;

interface LiboqsPackageMetadata {
	readonly version: string;
	readonly author: string;
}

export function loadLiboqsPackageMetadata(
	load: () => unknown = () => require("@heossihq/liboqs-native/package.json"),
): LiboqsPackageMetadata {
	try {
		const pkg = load() as {
			readonly version?: string;
			readonly liboqsVersion?: string;
			readonly author?: string;
		};
		return {
			version:
				typeof pkg.liboqsVersion === "string"
					? pkg.liboqsVersion
					: typeof pkg.version === "string"
						? pkg.version
						: "unavailable",
			author: typeof pkg.author === "string" ? pkg.author : "Open Quantum Safe",
		};
	} catch {
		return { version: "unavailable", author: "Open Quantum Safe" };
	}
}

const liboqsPackageMetadata = loadLiboqsPackageMetadata();

const liboqsConfigurationSchema = z

	.object({
		moduleId: z.string().min(1).optional(),
	})
	.strict();

/**
 * KEM algorithm mapping from QNSP internal names to liboqs algorithm names.
 * Each entry maps to an array of possible liboqs names (for compatibility across versions).
 * null means the algorithm is not a KEM.
 */
const KEM_ALGORITHM_MAP: Record<PqcAlgorithm, readonly string[] | null> = {
	// FIPS 203 - ML-KEM
	"kyber-512": ["ML-KEM-512", "Kyber512"],
	"kyber-768": ["ML-KEM-768", "Kyber768"],
	"kyber-1024": ["ML-KEM-1024", "Kyber1024"],
	// FIPS 204 - ML-DSA (signatures only)
	"dilithium-2": null,
	"dilithium-3": null,
	"dilithium-5": null,
	// FIPS 205 - SLH-DSA (signatures only)
	"sphincs-sha2-128f-simple": null,
	"sphincs-sha2-128s-simple": null,
	"sphincs-sha2-192f-simple": null,
	"sphincs-sha2-192s-simple": null,
	"sphincs-sha2-256f-simple": null,
	"sphincs-sha2-256s-simple": null,
	"sphincs-shake-128f-simple": null,
	"sphincs-shake-128s-simple": null,
	"sphincs-shake-192f-simple": null,
	"sphincs-shake-192s-simple": null,
	"sphincs-shake-256f-simple": null,
	"sphincs-shake-256s-simple": null,
	// Falcon (signatures only)
	"falcon-512": null,
	"falcon-1024": null,
	// NIST Round 4 KEMs
	"bike-l1": ["BIKE-L1"],
	"bike-l3": ["BIKE-L3"],
	"bike-l5": ["BIKE-L5"],
	// HQC: liboqs names it in the security-category form (HQC-1/HQC-3/HQC-5). The
	// mapping exists only so the name resolves; DISABLED_ALGORITHMS below removes HQC
	// from the supported set, so it is never offered or executed.
	"hqc-128": ["HQC-1"],
	"hqc-192": ["HQC-3"],
	"hqc-256": ["HQC-5"],
	// FrodoKEM (ISO standard)
	"frodokem-640-aes": ["FrodoKEM-640-AES"],
	"frodokem-640-shake": ["FrodoKEM-640-SHAKE"],
	"frodokem-976-aes": ["FrodoKEM-976-AES"],
	"frodokem-976-shake": ["FrodoKEM-976-SHAKE"],
	"frodokem-1344-aes": ["FrodoKEM-1344-AES"],
	"frodokem-1344-shake": ["FrodoKEM-1344-SHAKE"],
	// NIST Additional Signature Round 2 (signatures only)
	"mayo-1": null,
	"mayo-2": null,
	"mayo-3": null,
	"mayo-5": null,
	// CROSS removed by HEOSSI product decision (2026-11-04); see provider.ts.
	// UOV (NIST Additional Signatures Round 2, KEMs only = null)
	"ov-Is": null,
	"ov-Ip": null,
	"ov-III": null,
	"ov-V": null,
	"ov-Is-pkc": null,
	"ov-Ip-pkc": null,
	"ov-III-pkc": null,
	"ov-V-pkc": null,
	"ov-Is-pkc-skc": null,
	"ov-Ip-pkc-skc": null,
	"ov-III-pkc-skc": null,
	"ov-V-pkc-skc": null,
	// SNOVA (NIST Additional Signatures Round 3, signatures only = null)
	"snova-i-k": null,
	"snova-i-k-aes": null,
	"snova-i-b": null,
	"snova-i-b-aes": null,
	"snova-i-s": null,
	"snova-i-s-aes": null,
	"snova-iii-k": null,
	"snova-iii-k-aes": null,
	"snova-iii-b": null,
	"snova-iii-b-aes": null,
	"snova-iii-s": null,
	"snova-iii-s-aes": null,
	"snova-v-k": null,
	"snova-v-k-aes": null,
	"snova-v-b": null,
	"snova-v-b-aes": null,
	"snova-v-s": null,
	"snova-v-s-aes": null,
	// MQOM (NIST Additional Signatures Round 3 candidate, signatures only = null)
	"mqom3-cat1-gf16-fast-ct": null,
	"mqom3-cat1-gf16-fast-ot": null,
	"mqom3-cat1-gf16-short-ct": null,
	"mqom3-cat1-gf16-short-ot": null,
	"mqom3-cat1-gf2-shorter-ct": null,
	"mqom3-cat1-gf2-shorter-ot": null,
	"mqom3-cat3-gf16-fast-ct": null,
	"mqom3-cat3-gf16-fast-ot": null,
	"mqom3-cat3-gf16-short-ct": null,
	"mqom3-cat3-gf16-short-ot": null,
	"mqom3-cat3-gf2-shorter-ct": null,
	"mqom3-cat3-gf2-shorter-ot": null,
	"mqom3-cat5-gf16-fast-ct": null,
	"mqom3-cat5-gf16-fast-ot": null,
	"mqom3-cat5-gf16-short-ct": null,
	"mqom3-cat5-gf16-short-ot": null,
	"mqom3-cat5-gf2-shorter-ct": null,
	"mqom3-cat5-gf2-shorter-ot": null,
	// QR-UOV and SDitH (NIST Additional Signatures Round 3 candidates, signatures only = null)
	"qruov-1q7l10-aes": null,
	"qruov-1q7l10-shake": null,
	"qruov-1q31l3-aes": null,
	"qruov-1q31l3-shake": null,
	"qruov-1q31l10-aes": null,
	"qruov-1q31l10-shake": null,
	"qruov-1q127l3-aes": null,
	"qruov-1q127l3-shake": null,
	"qruov-1q127l10-aes": null,
	"qruov-1q127l10-shake": null,
	"qruov-3q7l10-aes": null,
	"qruov-3q7l10-shake": null,
	"qruov-3q31l3-aes": null,
	"qruov-3q31l3-shake": null,
	"qruov-3q31l10-aes": null,
	"qruov-3q31l10-shake": null,
	"qruov-3q127l3-aes": null,
	"qruov-3q127l3-shake": null,
	"qruov-3q127l10-aes": null,
	"qruov-3q127l10-shake": null,
	"qruov-5q7l10-aes": null,
	"qruov-5q7l10-shake": null,
	"qruov-5q31l3-aes": null,
	"qruov-5q31l3-shake": null,
	"qruov-5q31l10-aes": null,
	"qruov-5q31l10-shake": null,
	"qruov-5q127l3-aes": null,
	"qruov-5q127l3-shake": null,
	"qruov-5q127l10-aes": null,
	"qruov-5q127l10-shake": null,
	"sdith3-l1-gf2-short": null,
	"sdith3-l1-gf2-short-cipherpow": null,
	"sdith3-l1-gf2-fast": null,
	"sdith3-l1-gf2-fast-cipherpow": null,
	"sdith3-l3-gf2-short": null,
	"sdith3-l3-gf2-short-cipherpow": null,
	"sdith3-l3-gf2-fast": null,
	"sdith3-l3-gf2-fast-cipherpow": null,
	"sdith3-l5-gf2-short": null,
	"sdith3-l5-gf2-short-cipherpow": null,
	"sdith3-l5-gf2-fast": null,
	"sdith3-l5-gf2-fast-cipherpow": null,
	// NTRU (lattice-based KEM, re-added in liboqs 0.15)
	"ntru-hps-2048-509": ["NTRU-HPS-2048-509"],
	"ntru-hps-2048-677": ["NTRU-HPS-2048-677"],
	"ntru-hps-4096-821": ["NTRU-HPS-4096-821"],
	"ntru-hps-4096-1229": ["NTRU-HPS-4096-1229"],
	"ntru-hrss-701": ["NTRU-HRSS-701"],
	"ntru-hrss-1373": ["NTRU-HRSS-1373"],
	// NTRU-Prime (lattice-based KEM)
	sntrup761: ["sntrup761"],
	// SP 800-208 stateful signatures (verify-only; not KEMs)
	"lms-sha256-h5-w1": null,
	"lms-sha256-h5-w8": null,
	"lms-sha256-h10-w8": null,
	"lms-sha256-h15-w8": null,
	"lms-sha256-h20-w8": null,
	"lms-sha256-h25-w8": null,
	"xmss-sha2-10-192": null,
	"xmss-sha2-16-192": null,
	"xmss-sha2-20-192": null,
	"xmss-sha2-10-256": null,
	"xmss-sha2-16-256": null,
	"xmss-sha2-20-256": null,
};

/**
 * Signature algorithm mapping from QNSP internal names to liboqs algorithm names.
 * Each entry maps to an array of possible liboqs names (for compatibility across versions).
 * null means the algorithm is not a signature scheme.
 */
const SIGNATURE_ALGORITHM_MAP: Record<PqcAlgorithm, readonly string[] | null> = {
	// FIPS 203 - ML-KEM (KEMs only)
	"kyber-512": null,
	"kyber-768": null,
	"kyber-1024": null,
	// FIPS 204 - ML-DSA. Only the FIPS 204 mechanism is listed. Round-3 Dilithium
	// (liboqs "Dilithium2/3/5") is not FIPS 204 ML-DSA and is not interoperable
	// with it, so it must never be selected under this label: a build without
	// ML-DSA fails closed with PqcAlgorithmUnavailableError instead.
	"dilithium-2": ["ML-DSA-44"],
	"dilithium-3": ["ML-DSA-65"],
	"dilithium-5": ["ML-DSA-87"],
	// FIPS 205 - SLH-DSA
	"sphincs-sha2-128f-simple": [
		"SLH_DSA_PURE_SHA2_128F",
		"SLH-DSA-SHA2-128f",
		"SPHINCS+-SHA2-128f-simple",
	],
	"sphincs-sha2-128s-simple": [
		"SLH_DSA_PURE_SHA2_128S",
		"SLH-DSA-SHA2-128s",
		"SPHINCS+-SHA2-128s-simple",
	],
	"sphincs-sha2-192f-simple": [
		"SLH_DSA_PURE_SHA2_192F",
		"SLH-DSA-SHA2-192f",
		"SPHINCS+-SHA2-192f-simple",
	],
	"sphincs-sha2-192s-simple": [
		"SLH_DSA_PURE_SHA2_192S",
		"SLH-DSA-SHA2-192s",
		"SPHINCS+-SHA2-192s-simple",
	],
	"sphincs-sha2-256f-simple": [
		"SLH_DSA_PURE_SHA2_256F",
		"SLH-DSA-SHA2-256f",
		"SPHINCS+-SHA2-256f-simple",
	],
	"sphincs-sha2-256s-simple": [
		"SLH_DSA_PURE_SHA2_256S",
		"SLH-DSA-SHA2-256s",
		"SPHINCS+-SHA2-256s-simple",
	],
	"sphincs-shake-128f-simple": [
		"SLH_DSA_PURE_SHAKE_128F",
		"SLH-DSA-SHAKE-128f",
		"SPHINCS+-SHAKE-128f-simple",
	],
	"sphincs-shake-128s-simple": [
		"SLH_DSA_PURE_SHAKE_128S",
		"SLH-DSA-SHAKE-128s",
		"SPHINCS+-SHAKE-128s-simple",
	],
	"sphincs-shake-192f-simple": [
		"SLH_DSA_PURE_SHAKE_192F",
		"SLH-DSA-SHAKE-192f",
		"SPHINCS+-SHAKE-192f-simple",
	],
	"sphincs-shake-192s-simple": [
		"SLH_DSA_PURE_SHAKE_192S",
		"SLH-DSA-SHAKE-192s",
		"SPHINCS+-SHAKE-192s-simple",
	],
	"sphincs-shake-256f-simple": [
		"SLH_DSA_PURE_SHAKE_256F",
		"SLH-DSA-SHAKE-256f",
		"SPHINCS+-SHAKE-256f-simple",
	],
	"sphincs-shake-256s-simple": [
		"SLH_DSA_PURE_SHAKE_256S",
		"SLH-DSA-SHAKE-256s",
		"SPHINCS+-SHAKE-256s-simple",
	],
	// Falcon (NIST selected)
	"falcon-512": ["Falcon-512"],
	"falcon-1024": ["Falcon-1024"],
	// NIST Round 4 KEMs (KEMs only)
	"bike-l1": null,
	"bike-l3": null,
	"bike-l5": null,
	"hqc-128": null,
	"hqc-192": null,
	"hqc-256": null,
	// FrodoKEM (KEMs only)
	"frodokem-640-aes": null,
	"frodokem-640-shake": null,
	"frodokem-976-aes": null,
	"frodokem-976-shake": null,
	"frodokem-1344-aes": null,
	"frodokem-1344-shake": null,
	// NIST Additional Signature Round 2
	"mayo-1": ["MAYO-1"],
	"mayo-2": ["MAYO-2"],
	"mayo-3": ["MAYO-3"],
	"mayo-5": ["MAYO-5"],
	// CROSS removed by HEOSSI product decision (2026-11-04); see provider.ts.
	// UOV (NIST Additional Signatures Round 2)
	"ov-Is": ["OV-Is"],
	"ov-Ip": ["OV-Ip"],
	"ov-III": ["OV-III"],
	"ov-V": ["OV-V"],
	"ov-Is-pkc": ["OV-Is-pkc"],
	"ov-Ip-pkc": ["OV-Ip-pkc"],
	"ov-III-pkc": ["OV-III-pkc"],
	"ov-V-pkc": ["OV-V-pkc"],
	"ov-Is-pkc-skc": ["OV-Is-pkc-skc"],
	"ov-Ip-pkc-skc": ["OV-Ip-pkc-skc"],
	"ov-III-pkc-skc": ["OV-III-pkc-skc"],
	"ov-V-pkc-skc": ["OV-V-pkc-skc"],
	// SNOVA (NIST Additional Signatures Round 3; round-3 parameter sets since liboqs 0.17.0)
	"snova-i-k": ["SNOVA_I_K"],
	"snova-i-k-aes": ["SNOVA_I_K_AES"],
	"snova-i-b": ["SNOVA_I_B"],
	"snova-i-b-aes": ["SNOVA_I_B_AES"],
	"snova-i-s": ["SNOVA_I_S"],
	"snova-i-s-aes": ["SNOVA_I_S_AES"],
	"snova-iii-k": ["SNOVA_III_K"],
	"snova-iii-k-aes": ["SNOVA_III_K_AES"],
	"snova-iii-b": ["SNOVA_III_B"],
	"snova-iii-b-aes": ["SNOVA_III_B_AES"],
	"snova-iii-s": ["SNOVA_III_S"],
	"snova-iii-s-aes": ["SNOVA_III_S_AES"],
	"snova-v-k": ["SNOVA_V_K"],
	"snova-v-k-aes": ["SNOVA_V_K_AES"],
	"snova-v-b": ["SNOVA_V_B"],
	"snova-v-b-aes": ["SNOVA_V_B_AES"],
	"snova-v-s": ["SNOVA_V_S"],
	"snova-v-s-aes": ["SNOVA_V_S_AES"],
	// MQOM (NIST Additional Signatures Round 3 candidate). OQS public identifiers
	// equal the MQOM v3 parameter-set names exactly (verified against the pinned
	// liboqs 0.17.0 build header src/sig/sig.h OQS_SIG_alg_mqom_mqom3_*).
	"mqom3-cat1-gf16-fast-ct": ["mqom3_cat1_gf16_fast_ct"],
	"mqom3-cat1-gf16-fast-ot": ["mqom3_cat1_gf16_fast_ot"],
	"mqom3-cat1-gf16-short-ct": ["mqom3_cat1_gf16_short_ct"],
	"mqom3-cat1-gf16-short-ot": ["mqom3_cat1_gf16_short_ot"],
	"mqom3-cat1-gf2-shorter-ct": ["mqom3_cat1_gf2_shorter_ct"],
	"mqom3-cat1-gf2-shorter-ot": ["mqom3_cat1_gf2_shorter_ot"],
	"mqom3-cat3-gf16-fast-ct": ["mqom3_cat3_gf16_fast_ct"],
	"mqom3-cat3-gf16-fast-ot": ["mqom3_cat3_gf16_fast_ot"],
	"mqom3-cat3-gf16-short-ct": ["mqom3_cat3_gf16_short_ct"],
	"mqom3-cat3-gf16-short-ot": ["mqom3_cat3_gf16_short_ot"],
	"mqom3-cat3-gf2-shorter-ct": ["mqom3_cat3_gf2_shorter_ct"],
	"mqom3-cat3-gf2-shorter-ot": ["mqom3_cat3_gf2_shorter_ot"],
	"mqom3-cat5-gf16-fast-ct": ["mqom3_cat5_gf16_fast_ct"],
	"mqom3-cat5-gf16-fast-ot": ["mqom3_cat5_gf16_fast_ot"],
	"mqom3-cat5-gf16-short-ct": ["mqom3_cat5_gf16_short_ct"],
	"mqom3-cat5-gf16-short-ot": ["mqom3_cat5_gf16_short_ot"],
	"mqom3-cat5-gf2-shorter-ct": ["mqom3_cat5_gf2_shorter_ct"],
	"mqom3-cat5-gf2-shorter-ot": ["mqom3_cat5_gf2_shorter_ot"],
	// QR-UOV and SDitH (NIST Additional Signatures Round 3 candidates, liboqs 0.17.0 names)
	"qruov-1q7l10-aes": ["QRUOV-1q7L10-aes"],
	"qruov-1q7l10-shake": ["QRUOV-1q7L10-shake"],
	"qruov-1q31l3-aes": ["QRUOV-1q31L3-aes"],
	"qruov-1q31l3-shake": ["QRUOV-1q31L3-shake"],
	"qruov-1q31l10-aes": ["QRUOV-1q31L10-aes"],
	"qruov-1q31l10-shake": ["QRUOV-1q31L10-shake"],
	"qruov-1q127l3-aes": ["QRUOV-1q127L3-aes"],
	"qruov-1q127l3-shake": ["QRUOV-1q127L3-shake"],
	"qruov-1q127l10-aes": ["QRUOV-1q127L10-aes"],
	"qruov-1q127l10-shake": ["QRUOV-1q127L10-shake"],
	"qruov-3q7l10-aes": ["QRUOV-3q7L10-aes"],
	"qruov-3q7l10-shake": ["QRUOV-3q7L10-shake"],
	"qruov-3q31l3-aes": ["QRUOV-3q31L3-aes"],
	"qruov-3q31l3-shake": ["QRUOV-3q31L3-shake"],
	"qruov-3q31l10-aes": ["QRUOV-3q31L10-aes"],
	"qruov-3q31l10-shake": ["QRUOV-3q31L10-shake"],
	"qruov-3q127l3-aes": ["QRUOV-3q127L3-aes"],
	"qruov-3q127l3-shake": ["QRUOV-3q127L3-shake"],
	"qruov-3q127l10-aes": ["QRUOV-3q127L10-aes"],
	"qruov-3q127l10-shake": ["QRUOV-3q127L10-shake"],
	"qruov-5q7l10-aes": ["QRUOV-5q7L10-aes"],
	"qruov-5q7l10-shake": ["QRUOV-5q7L10-shake"],
	"qruov-5q31l3-aes": ["QRUOV-5q31L3-aes"],
	"qruov-5q31l3-shake": ["QRUOV-5q31L3-shake"],
	"qruov-5q31l10-aes": ["QRUOV-5q31L10-aes"],
	"qruov-5q31l10-shake": ["QRUOV-5q31L10-shake"],
	"qruov-5q127l3-aes": ["QRUOV-5q127L3-aes"],
	"qruov-5q127l3-shake": ["QRUOV-5q127L3-shake"],
	"qruov-5q127l10-aes": ["QRUOV-5q127L10-aes"],
	"qruov-5q127l10-shake": ["QRUOV-5q127L10-shake"],
	"sdith3-l1-gf2-short": ["SDitH3-L1-gf2-short"],
	"sdith3-l1-gf2-short-cipherpow": ["SDitH3-L1-gf2-short-cipherpow"],
	"sdith3-l1-gf2-fast": ["SDitH3-L1-gf2-fast"],
	"sdith3-l1-gf2-fast-cipherpow": ["SDitH3-L1-gf2-fast-cipherpow"],
	"sdith3-l3-gf2-short": ["SDitH3-L3-gf2-short"],
	"sdith3-l3-gf2-short-cipherpow": ["SDitH3-L3-gf2-short-cipherpow"],
	"sdith3-l3-gf2-fast": ["SDitH3-L3-gf2-fast"],
	"sdith3-l3-gf2-fast-cipherpow": ["SDitH3-L3-gf2-fast-cipherpow"],
	"sdith3-l5-gf2-short": ["SDitH3-L5-gf2-short"],
	"sdith3-l5-gf2-short-cipherpow": ["SDitH3-L5-gf2-short-cipherpow"],
	"sdith3-l5-gf2-fast": ["SDitH3-L5-gf2-fast"],
	"sdith3-l5-gf2-fast-cipherpow": ["SDitH3-L5-gf2-fast-cipherpow"],
	// NTRU (KEMs only)
	"ntru-hps-2048-509": null,
	"ntru-hps-2048-677": null,
	"ntru-hps-4096-821": null,
	"ntru-hps-4096-1229": null,
	"ntru-hrss-701": null,
	"ntru-hrss-1373": null,
	// NTRU-Prime (KEMs only)
	sntrup761: null,
	// SP 800-208 stateful signatures (verify-only)
	"lms-sha256-h5-w1": ["LMS_SHA256_H5_W1"],
	"lms-sha256-h5-w8": ["LMS_SHA256_H5_W8"],
	"lms-sha256-h10-w8": ["LMS_SHA256_H10_W8"],
	"lms-sha256-h15-w8": ["LMS_SHA256_H15_W8"],
	"lms-sha256-h20-w8": ["LMS_SHA256_H20_W8"],
	"lms-sha256-h25-w8": ["LMS_SHA256_H25_W8"],
	"xmss-sha2-10-192": ["XMSS-SHA2_10_192"],
	"xmss-sha2-16-192": ["XMSS-SHA2_16_192"],
	"xmss-sha2-20-192": ["XMSS-SHA2_20_192"],
	"xmss-sha2-10-256": ["XMSS-SHA2_10_256"],
	"xmss-sha2-16-256": ["XMSS-SHA2_16_256"],
	"xmss-sha2-20-256": ["XMSS-SHA2_20_256"],
};

type KemAlgorithm = keyof typeof KEM_ALGORITHM_MAP;
type SignatureAlgorithm = keyof typeof SIGNATURE_ALGORITHM_MAP;

interface LiboqsKem {
	generateKeypair(): { publicKey: Uint8Array; secretKey: Uint8Array };
	encapsulate(publicKey: Uint8Array): { ciphertext: Uint8Array; sharedSecret: Uint8Array };
	decapsulate(ciphertext: Uint8Array, secretKey: Uint8Array): Uint8Array;
	free?: () => void;
}

interface LiboqsSignature {
	generateKeypair(): { publicKey: Uint8Array; secretKey: Uint8Array };
	sign(message: Uint8Array, secretKey: Uint8Array): Uint8Array;
	verify(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean;
	free?: () => void;
}

/** Verify-only stateful signature (LMS / XMSS, SP 800-208). */
interface LiboqsStatefulSignature {
	verify(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean;
	details(): {
		readonly name: string;
		readonly lengthPublicKey: number;
		readonly lengthSignature: number;
		readonly keygenAndSignSupported: boolean;
	};
	free?: () => void;
}

/**
 * SP 800-208 stateful parameter sets exposed for verification.
 *
 * Kept as an explicit set rather than derived from the alias map so an addition
 * to the registry cannot silently make a stateful scheme selectable for signing.
 */
export const STATEFUL_SIGNATURE_ALGORITHMS: ReadonlySet<string> = new Set([
	"lms-sha256-h5-w1",
	"lms-sha256-h5-w8",
	"lms-sha256-h10-w8",
	"lms-sha256-h15-w8",
	"lms-sha256-h20-w8",
	"lms-sha256-h25-w8",
	"xmss-sha2-10-192",
	"xmss-sha2-16-192",
	"xmss-sha2-20-192",
	"xmss-sha2-10-256",
	"xmss-sha2-16-256",
	"xmss-sha2-20-256",
]);

export function isStatefulSignature(algorithm: string): boolean {
	return STATEFUL_SIGNATURE_ALGORITHMS.has(algorithm);
}

interface LiboqsModule {
	readonly version?: () => string | undefined;
	readonly KEM: new (algorithm: string) => LiboqsKem;
	readonly Sig: new (algorithm: string) => LiboqsSignature;
	readonly SigStfl?: new (algorithm: string) => LiboqsStatefulSignature;
	readonly getSupportedKems?: () => readonly string[];
	readonly getSupportedSignatures?: () => readonly string[];
	readonly isKemAlgorithmSupported?: (algorithm: string) => boolean;
	readonly isSignatureAlgorithmSupported?: (algorithm: string) => boolean;
	readonly getSupportedStatefulSignatures?: () => readonly string[];
	readonly isStatefulSignatureSupported?: (algorithm: string) => boolean;
	readonly statefulKeygenAndSignSupported?: () => boolean;
}

interface LiboqsFactoryDependencies {
	readonly loadModule?: (moduleId: string) => Promise<LiboqsModule>;
}

interface LiboqsCapabilities {
	readonly kem: Set<KemAlgorithm>;
	readonly signatures: Set<SignatureAlgorithm>;
}

interface DefaultModuleNamespace {
	readonly default?: LiboqsModule;
}

/**
 * Algorithms that exist in the PqcAlgorithm union + retain code paths, but are NOT
 * offered. HQC is permanently out of QNSI (founder decision 2026-07-08): QNSI-operated
 * crypto is NIST-finalized only and HQC has no FIPS standard. liboqs 0.13.0 to 0.15.0
 * built HQC OFF by default (CVE-2025-48946, CVE-2025-52473); liboqs 0.16.0 and 0.17.0
 * default it ON, so since the 0.17.0 upgrade the QNSI builder sets
 * OQS_ENABLE_KEM_HQC=OFF explicitly (tooling/docker/liboqs-builder-base.Dockerfile).
 * Kept local (not imported from @heossihq/qnsi-security) to avoid a cryptography→security
 * dependency cycle; the canonical list is crypto-policy.ts DISABLED_KEM_ALGORITHMS.
 */
const DISABLED_ALGORITHMS: ReadonlySet<PqcAlgorithm> = new Set(["hqc-128", "hqc-192", "hqc-256"]);

/**
 * All PQC algorithms supported by QNSP via liboqs.
 * Derived from the keys of KEM_ALGORITHM_MAP, minus DISABLED_ALGORITHMS.
 */
const SUPPORTED_ALGORITHMS: readonly PqcAlgorithm[] = (
	Object.keys(KEM_ALGORITHM_MAP) as PqcAlgorithm[]
).filter((algorithm) => !DISABLED_ALGORITHMS.has(algorithm));

export function normalizeUint8Array(value: Uint8Array): Uint8Array {
	return value instanceof Uint8Array ? value : Uint8Array.from(value);
}

export function resolveImportedModule(
	imported: LiboqsModule | DefaultModuleNamespace,
): LiboqsModule {
	if ("default" in imported && imported.default) {
		return imported.default;
	}
	return imported as LiboqsModule;
}

const LIBOQS_MISSING_MESSAGE =
	"@heossihq/liboqs-native is not installed. " +
	"It is an optional dependency of @heossihq/qnsi-cryptography that is only distributed via GitHub Packages. " +
	"To enable the native liboqs provider, configure an .npmrc scope mapping " +
	"(echo '@heossi:registry=https://npm.pkg.github.com' >> .npmrc) and run " +
	"`npm install @heossihq/liboqs-native`. " +
	"Alternatively, use the pure-JS noble provider via " +
	"`initializeExternalPqcProvider('noble')`, which is always available.";

export function isModuleNotFoundError(error: unknown): boolean {
	if (!(error instanceof Error)) {
		return false;
	}
	const code = (error as NodeJS.ErrnoException).code;
	return (
		code === "ERR_MODULE_NOT_FOUND" ||
		code === "MODULE_NOT_FOUND" ||
		code === "ERR_PACKAGE_PATH_NOT_EXPORTED"
	);
}

export async function defaultLoadModule(
	moduleId: string,
	importModule: typeof runtimeImport = runtimeImport,
	importDefault: () => Promise<LiboqsModule | DefaultModuleNamespace> = async () =>
		(await import("@heossihq/liboqs-native")) as LiboqsModule | DefaultModuleNamespace,
): Promise<LiboqsModule> {
	try {
		const imported: LiboqsModule | DefaultModuleNamespace =
			moduleId === DEFAULT_MODULE_ID ? await importDefault() : await importModule(moduleId);
		return resolveImportedModule(imported);
	} catch (error) {
		if (moduleId === DEFAULT_MODULE_ID && isModuleNotFoundError(error)) {
			throw new Error(LIBOQS_MISSING_MESSAGE, { cause: error });
		}
		throw error;
	}
}

function ensureKemAlgorithm(algorithm: PqcAlgorithm): asserts algorithm is KemAlgorithm {
	if (KEM_ALGORITHM_MAP[algorithm] === null) {
		throw new Error(`Algorithm '${algorithm}' is not a KEM algorithm in liboqs`);
	}
}

function ensureSignatureAlgorithm(
	algorithm: PqcAlgorithm,
): asserts algorithm is SignatureAlgorithm {
	if (SIGNATURE_ALGORITHM_MAP[algorithm] === null) {
		throw new Error(`Algorithm '${algorithm}' is not a signature algorithm in liboqs`);
	}
}

function withKemInstance<T>(
	liboqs: LiboqsModule,
	algorithm: KemAlgorithm,
	fn: (kem: LiboqsKem) => T,
): T {
	const kem = new liboqs.KEM(resolveKemAlias(liboqs, algorithm));
	try {
		return fn(kem);
	} finally {
		kem.free?.();
	}
}

function withSignatureInstance<T>(
	liboqs: LiboqsModule,
	algorithm: SignatureAlgorithm,
	fn: (sig: LiboqsSignature) => T,
): T {
	const signature = new liboqs.Sig(resolveSignatureAlias(liboqs, algorithm));
	try {
		return fn(signature);
	} finally {
		signature.free?.();
	}
}

function withStatefulSignatureInstance<T>(
	liboqs: LiboqsModule,
	algorithm: SignatureAlgorithm,
	fn: (sig: LiboqsStatefulSignature) => T,
): T {
	if (!liboqs.SigStfl) {
		throw new Error("stateful signatures unsupported: addon exposes no SigStfl");
	}
	// Only reached for STATEFUL_SIGNATURE_ALGORITHMS, each of which has a non-empty
	// alias entry in SIGNATURE_ALGORITHM_MAP (asserted by the stateful test suite).
	const aliases = SIGNATURE_ALGORITHM_MAP[algorithm] as readonly string[];
	let lastError: unknown;
	for (const alias of aliases) {
		if (liboqs.isStatefulSignatureSupported && !liboqs.isStatefulSignatureSupported(alias)) {
			continue;
		}
		try {
			const instance = new liboqs.SigStfl(alias);
			try {
				return fn(instance);
			} finally {
				instance.free?.();
			}
		} catch (error) {
			lastError = error;
		}
	}
	throw new Error(
		`stateful signature algorithm '${algorithm}' is not available in this build${
			lastError instanceof Error ? `: ${lastError.message}` : ""
		}`,
	);
}

function detectCapabilities(liboqs: LiboqsModule): LiboqsCapabilities {
	const kem = new Set<KemAlgorithm>();
	const signatures = new Set<SignatureAlgorithm>();

	for (const algorithm of SUPPORTED_ALGORITHMS) {
		const kemAliases = KEM_ALGORITHM_MAP[algorithm];
		if (kemAliases) {
			const supported = kemAliases.some((alias) => isKemSupported(liboqs, alias));
			if (supported) {
				kem.add(algorithm as KemAlgorithm);
			}
			continue;
		}

		const signatureAliases = SIGNATURE_ALGORITHM_MAP[algorithm];
		if (signatureAliases?.some((alias) => isSignatureSupported(liboqs, alias))) {
			signatures.add(algorithm as SignatureAlgorithm);
		}
	}

	return { kem, signatures };
}

export function isKemSupported(liboqs: LiboqsModule, algorithm: string): boolean {
	if (typeof liboqs.isKemAlgorithmSupported === "function") {
		return liboqs.isKemAlgorithmSupported(algorithm);
	}

	const supportedList = liboqs.getSupportedKems?.();
	if (Array.isArray(supportedList)) {
		return supportedList.includes(algorithm);
	}

	try {
		withKemInstance(liboqs, toInternalKemAlgorithm(algorithm), () => undefined);
		return true;
	} catch {
		return false;
	}
}

export function isSignatureSupported(liboqs: LiboqsModule, algorithm: string): boolean {
	if (typeof liboqs.isSignatureAlgorithmSupported === "function") {
		return liboqs.isSignatureAlgorithmSupported(algorithm);
	}

	const supportedList = liboqs.getSupportedSignatures?.();
	if (Array.isArray(supportedList)) {
		return supportedList.includes(algorithm);
	}

	try {
		withSignatureInstance(liboqs, toInternalSignatureAlgorithm(algorithm), () => undefined);
		return true;
	} catch {
		return false;
	}
}

export function toInternalKemAlgorithm(algorithm: string): KemAlgorithm {
	const entry = Object.entries(KEM_ALGORITHM_MAP).find(
		([, value]) => Array.isArray(value) && value.includes(algorithm),
	);
	if (!entry) {
		throw new Error(`Unsupported liboqs KEM algorithm identifier '${algorithm}'`);
	}
	return entry[0] as KemAlgorithm;
}

export function toInternalSignatureAlgorithm(algorithm: string): SignatureAlgorithm {
	const entry = Object.entries(SIGNATURE_ALGORITHM_MAP).find(
		([, value]) => Array.isArray(value) && value.includes(algorithm),
	);
	if (!entry) {
		throw new Error(`Unsupported liboqs signature algorithm identifier '${algorithm}'`);
	}
	return entry[0] as SignatureAlgorithm;
}

export function resolveKemAlias(liboqs: LiboqsModule, algorithm: KemAlgorithm): string {
	const aliases = KEM_ALGORITHM_MAP[algorithm];
	if (!aliases || aliases.length === 0) {
		throw new Error(`No liboqs aliases defined for KEM algorithm '${algorithm}'`);
	}

	for (const alias of aliases) {
		try {
			// Quick instantiation check without leaking instances.
			const instance = new liboqs.KEM(alias);
			instance.free?.();
			return alias;
		} catch {
			// try next alias
		}
	}

	throw new PqcAlgorithmUnavailableError(
		algorithm,
		`None of the aliases (${aliases.join(", ")}) are supported for KEM '${algorithm}'`,
	);
}

export function resolveSignatureAlias(liboqs: LiboqsModule, algorithm: SignatureAlgorithm): string {
	const aliases = SIGNATURE_ALGORITHM_MAP[algorithm];
	if (!aliases || aliases.length === 0) {
		throw new Error(`No liboqs aliases defined for signature algorithm '${algorithm}'`);
	}

	for (const alias of aliases) {
		try {
			const instance = new liboqs.Sig(alias);
			instance.free?.();
			return alias;
		} catch {
			// try next alias
		}
	}

	throw new PqcAlgorithmUnavailableError(
		algorithm,
		`None of the aliases (${aliases.join(", ")}) are supported for signature algorithm '${algorithm}'`,
	);
}

function createProvider(liboqs: LiboqsModule, allowed: ReadonlySet<PqcAlgorithm>): PqcProvider {
	const allowedAlgorithms = new Set(allowed);

	const ensureAllowed = (algorithm: PqcAlgorithm): void => {
		if (!allowedAlgorithms.has(algorithm)) {
			throw new PqcAlgorithmUnavailableError(
				algorithm,
				`Algorithm '${algorithm}' is not enabled for this liboqs provider`,
			);
		}
	};

	return {
		name: "liboqs",

		async generateKeyPair({
			algorithm,
			seed,
		}: GenerateKeyPairOptions): Promise<{ keyPair: PqcKeyPair }> {
			ensureAllowed(algorithm);

			if (isStatefulSignature(algorithm)) {
				throw new Error(
					`${algorithm} is a stateful hash-based signature scheme (SP 800-208) and is verify-only in this platform. Key generation is refused: the native liboqs build does not enable stateful key/signature generation (OQS_HAZARDOUS_EXPERIMENTAL_ENABLE_SIG_STFL_KEY_SIG_GEN is off), and SP 800-208 requires key and signature generation to run in a hardware cryptographic module that does not export secret keying material, so software keygen would not be conformant. Use the HSM-backed PKCS#11 path for conformant LMS/XMSS key and signature generation.`,
				);
			}

			if (KEM_ALGORITHM_MAP[algorithm]) {
				ensureKemAlgorithm(algorithm);
				return withKemInstance(liboqs, algorithm, (kem) => {
					if (seed) {
						throw new Error("Seeded KEM key generation is not supported by liboqs");
					}
					const { publicKey, secretKey } = kem.generateKeypair();
					return {
						keyPair: {
							algorithm,
							publicKey: normalizeUint8Array(publicKey),
							privateKey: normalizeUint8Array(secretKey),
						},
					};
				});
			}

			ensureSignatureAlgorithm(algorithm);
			return withSignatureInstance(liboqs, algorithm, (sig) => {
				if (seed) {
					throw new Error("Seeded signature key generation is not supported by liboqs");
				}
				const { publicKey, secretKey } = sig.generateKeypair();
				return {
					keyPair: {
						algorithm,
						publicKey: normalizeUint8Array(publicKey),
						privateKey: normalizeUint8Array(secretKey),
					},
				};
			});
		},

		async encapsulate({ algorithm, publicKey }: EncapsulateOptions): Promise<EncapsulationResult> {
			ensureAllowed(algorithm);
			ensureKemAlgorithm(algorithm);

			return withKemInstance(liboqs, algorithm, (kem) => {
				const { ciphertext, sharedSecret } = kem.encapsulate(normalizeUint8Array(publicKey));
				return {
					ciphertext: normalizeUint8Array(ciphertext),
					sharedSecret: normalizeUint8Array(sharedSecret),
				};
			});
		},

		async decapsulate({
			algorithm,
			privateKey,
			ciphertext,
		}: DecapsulateOptions): Promise<Uint8Array> {
			ensureAllowed(algorithm);
			ensureKemAlgorithm(algorithm);

			return withKemInstance(liboqs, algorithm, (kem) =>
				normalizeUint8Array(
					kem.decapsulate(normalizeUint8Array(ciphertext), normalizeUint8Array(privateKey)),
				),
			);
		},

		async sign({ algorithm, data, privateKey }: SignOptions): Promise<SignatureResult> {
			ensureAllowed(algorithm);
			ensureSignatureAlgorithm(algorithm);

			// Stateful schemes are verify-only. Refuse explicitly rather than letting
			// a caller discover it when a signature silently fails or, worse, when a
			// one-time index is reused (which breaks the scheme's security).
			if (isStatefulSignature(algorithm)) {
				throw new Error(
					`${algorithm} is a stateful hash-based signature scheme (SP 800-208) and is verify-only in this platform. Signing is refused: the native liboqs build does not enable stateful key/signature generation (OQS_HAZARDOUS_EXPERIMENTAL_ENABLE_SIG_STFL_KEY_SIG_GEN is off), and SP 800-208 requires signature generation to run in a hardware cryptographic module that does not export secret keying material, so software signing would not be conformant and must never be labelled SP 800-208 or CNSA 2.0 conformant. Use the HSM-backed PKCS#11 path for conformant LMS/XMSS signing.`,
				);
			}

			return withSignatureInstance(liboqs, algorithm, (sig) => {
				const signature = sig.sign(normalizeUint8Array(data), normalizeUint8Array(privateKey));
				return {
					signature: normalizeUint8Array(signature),
					algorithm,
				};
			});
		},

		async verify({ algorithm, data, signature, publicKey }: VerifyOptions): Promise<boolean> {
			ensureAllowed(algorithm);
			ensureSignatureAlgorithm(algorithm);

			// Stateful schemes verify without any key state, so they are routed to the
			// dedicated instance rather than being refused.
			if (isStatefulSignature(algorithm)) {
				return withStatefulSignatureInstance(liboqs, algorithm, (sig) =>
					sig.verify(
						normalizeUint8Array(data),
						normalizeUint8Array(signature),
						normalizeUint8Array(publicKey),
					),
				);
			}

			return withSignatureInstance(liboqs, algorithm, (sig) =>
				sig.verify(
					normalizeUint8Array(data),
					normalizeUint8Array(signature),
					normalizeUint8Array(publicKey),
				),
			);
		},

		async hash(data: Uint8Array, algorithm = DEFAULT_HASH_ALGORITHM): Promise<HashResult> {
			const digest = createHash(algorithm).update(data).digest();
			return {
				digest: normalizeUint8Array(digest),
				algorithm,
			};
		},
	};
}

function validateRequestedAlgorithms(
	requested: readonly PqcAlgorithm[] | undefined,
	capabilities: LiboqsCapabilities,
): Set<PqcAlgorithm> {
	if (!requested || requested.length === 0) {
		return new Set<PqcAlgorithm>([...capabilities.kem, ...capabilities.signatures]);
	}

	const result = new Set<PqcAlgorithm>();

	for (const algorithm of requested) {
		if (
			capabilities.kem.has(algorithm as KemAlgorithm) ||
			capabilities.signatures.has(algorithm as SignatureAlgorithm)
		) {
			result.add(algorithm);
			continue;
		}

		throw new Error(
			`Algorithm '${algorithm}' is not supported by the liboqs module in this environment`,
		);
	}

	return result;
}

function resolveModuleId(options?: ExternalPqcProviderInitOptions): string {
	const configuration = liboqsConfigurationSchema.parse(options?.configuration ?? {});
	return configuration.moduleId ?? DEFAULT_MODULE_ID;
}

export function createLiboqsProviderFactory(
	dependencies: LiboqsFactoryDependencies = {},
): ExternalPqcProviderFactory {
	const loadModule = dependencies.loadModule ?? defaultLoadModule;

	return {
		metadata: {
			name: "liboqs",
			author: liboqsPackageMetadata.author,
			supportedAlgorithms: SUPPORTED_ALGORITHMS,
			version: liboqsPackageMetadata.version,
		},
		probe: async () => {
			const moduleId = resolveModuleId();
			await loadModule(moduleId);
			return true;
		},
		create: async (options) => {
			const moduleId = resolveModuleId(options);
			const liboqs = await loadModule(moduleId);
			const capabilities = detectCapabilities(liboqs);
			const allowed = validateRequestedAlgorithms(options?.algorithms, capabilities);

			if (allowed.size === 0) {
				throw new Error("No liboqs algorithms are available with the current module configuration");
			}

			return createProvider(liboqs, allowed);
		},
	};
}

export const liboqsProviderFactory = createLiboqsProviderFactory();

export function registerLiboqsProvider(): void {
	registerExternalPqcProvider(liboqsProviderFactory);
}

registerLiboqsProvider();
