import { getAlgorithmLifecycle } from "./algorithm-lifecycle.js";
import type { PqcAlgorithm } from "./provider.js";

/**
 * Core NIST-finalized PQC KEM algorithms (FIPS 203 - ML-KEM).
 * These are the primary production-enforced KEMs.
 */
export const PQC_CORE_KEM_ALGORITHMS = ["kyber-512", "kyber-768", "kyber-1024"] as const;

/**
 * Every PQC KEM identifier in the PqcAlgorithm union, used to classify a name as
 * a KEM. This is a classification list, not the offered catalog: the offered KEMs
 * are crypto-policy SUPPORTED_KEM_ALGORITHMS. HQC stays here only so an HQC name
 * is classified as a KEM and then refused; QNSI never offers HQC (founder
 * decision 2026-07-08; crypto-policy DISABLED_KEM_ALGORITHMS, liboqs.ts
 * DISABLED_ALGORITHMS).
 */
export const PQC_KEM_ALGORITHMS = [
	// FIPS 203 - ML-KEM (NIST finalized)
	"kyber-512",
	"kyber-768",
	"kyber-1024",
	// HQC: classification only, disabled and never offered (see above)
	"hqc-128",
	"hqc-192",
	"hqc-256",
	// BIKE (NIST Round 4, not selected (NIST IR 8545))
	"bike-l1",
	"bike-l3",
	"bike-l5",
	// FrodoKEM (ISO standard)
	"frodokem-640-aes",
	"frodokem-640-shake",
	"frodokem-976-aes",
	"frodokem-976-shake",
	"frodokem-1344-aes",
	"frodokem-1344-shake",
	// NTRU (lattice-based, re-added in liboqs 0.15)
	"ntru-hps-2048-509",
	"ntru-hps-2048-677",
	"ntru-hps-4096-821",
	"ntru-hps-4096-1229",
	"ntru-hrss-701",
	"ntru-hrss-1373",
	// NTRU-Prime
	"sntrup761",
] as const;
export type PqcKemAlgorithm = (typeof PQC_KEM_ALGORITHMS)[number];

/**
 * Core NIST-finalized PQC signature algorithms: ML-DSA (FIPS 204) and SLH-DSA
 * (FIPS 205). These are the primary production-enforced signatures.
 *
 * Falcon / FN-DSA is intentionally NOT in this set. FN-DSA is standardized under
 * FIPS 206, which NIST issued only as an Initial Public Draft (submitted August
 * 2025) with the final standard expected in 2026-2027; it is pre-standard, not
 * finalized. Listing it as a "core NIST-finalized" signature would be a false
 * standardization claim. Its pre-standard status is tracked in
 * ALGORITHM_LIFECYCLE_REGISTRY (status NIST_DRAFT, "FIPS 206 (not yet published)") in
 * algorithm-lifecycle.ts, verified against csrc.nist.gov on
 * STANDARDS_BASELINE_VERIFIED_AT.
 */
export const PQC_CORE_SIGNATURE_ALGORITHMS = [
	"dilithium-2",
	"dilithium-3",
	"dilithium-5",
	"sphincs-shake-128f-simple",
	"sphincs-shake-256f-simple",
] as const;

/**
 * All PQC signature algorithms supported by QNSP via liboqs.
 * Includes NIST-finalized, NIST-draft, and additional candidates.
 * Actual runtime availability depends on the installed liboqs build.
 */
export const PQC_SIGNATURE_ALGORITHMS = [
	// FIPS 204 - ML-DSA (NIST finalized)
	"dilithium-2",
	"dilithium-3",
	"dilithium-5",
	// FIPS 205 - SLH-DSA (NIST finalized)
	"sphincs-sha2-128f-simple",
	"sphincs-sha2-128s-simple",
	"sphincs-sha2-192f-simple",
	"sphincs-sha2-192s-simple",
	"sphincs-sha2-256f-simple",
	"sphincs-sha2-256s-simple",
	"sphincs-shake-128f-simple",
	"sphincs-shake-128s-simple",
	"sphincs-shake-192f-simple",
	"sphincs-shake-192s-simple",
	"sphincs-shake-256f-simple",
	"sphincs-shake-256s-simple",
	// FN-DSA / Falcon (FIPS 206, not yet published)
	"falcon-512",
	"falcon-1024",
	// MAYO (NIST Additional Signatures Round 2)
	"mayo-1",
	"mayo-2",
	"mayo-3",
	"mayo-5",
	// CROSS removed by HEOSSI product decision (2026-11-04): QNSI has no external
	// tenants requiring it. CROSS is an active NIST Additional Digital Signature
	// Schemes (onramp) Round 2 candidate (code-based, NIST IR 8528); it is not
	// NIST-standardized and was never a QNSI default or an enforced tier algorithm.
	// Source: https://csrc.nist.gov/projects/pqc-dig-sig/round-2-additional-signatures
	// (verified 2026-11-05).
	// UOV (NIST Additional Signatures Round 2)
	"ov-Is",
	"ov-Ip",
	"ov-III",
	"ov-V",
	"ov-Is-pkc",
	"ov-Ip-pkc",
	"ov-III-pkc",
	"ov-V-pkc",
	"ov-Is-pkc-skc",
	"ov-Ip-pkc-skc",
	"ov-III-pkc-skc",
	"ov-V-pkc-skc",
	// SNOVA (NIST Additional Signatures Round 3; round-3 parameter sets since liboqs 0.17.0)
	"snova-i-k",
	"snova-i-k-aes",
	"snova-i-b",
	"snova-i-b-aes",
	"snova-i-s",
	"snova-i-s-aes",
	"snova-iii-k",
	"snova-iii-k-aes",
	"snova-iii-b",
	"snova-iii-b-aes",
	"snova-iii-s",
	"snova-iii-s-aes",
	"snova-v-k",
	"snova-v-k-aes",
	"snova-v-b",
	"snova-v-b-aes",
	"snova-v-s",
	"snova-v-s-aes",
	// MQOM (MQ on my Mind) - NIST Additional Digital Signature Schemes Round 3
	// candidate (NIST IR 8610, selected 2026-05-14). Multivariate-quadratic based.
	// Available in the pinned liboqs 0.17.0 build (sig_mqom.h; MQOM v3 round-3
	// implementation, which replaced the incompatible v2 sets). Registered as status NIST_DRAFT in
	// algorithm-lifecycle.ts so it sits in the extended pool only: it never
	// satisfies the standardized pool, is never a default, and requires a
	// time-bounded DraftOptIn to be admitted (assurance-resolver.ts in
	// @heossihq/qnsi-security). Claimed NIST category per the liboqs 0.17.0
	// mqom.yml (cat1 -> level 1, cat3 -> level 3, cat5 -> level 5).
	// Sources: https://csrc.nist.gov/Projects/pqc-dig-sig/round-3-additional-signatures
	// and https://csrc.nist.gov/pubs/ir/8610/final (candidate list) and
	// https://openquantumsafe.org/liboqs/algorithms/sig/mqom (parameter sets /
	// claimed levels), all verified 2026-12-11.
	"mqom3-cat1-gf16-fast-ct",
	"mqom3-cat1-gf16-fast-ot",
	"mqom3-cat1-gf16-short-ct",
	"mqom3-cat1-gf16-short-ot",
	"mqom3-cat1-gf2-shorter-ct",
	"mqom3-cat1-gf2-shorter-ot",
	"mqom3-cat3-gf16-fast-ct",
	"mqom3-cat3-gf16-fast-ot",
	"mqom3-cat3-gf16-short-ct",
	"mqom3-cat3-gf16-short-ot",
	"mqom3-cat3-gf2-shorter-ct",
	"mqom3-cat3-gf2-shorter-ot",
	"mqom3-cat5-gf16-fast-ct",
	"mqom3-cat5-gf16-fast-ot",
	"mqom3-cat5-gf16-short-ct",
	"mqom3-cat5-gf16-short-ot",
	"mqom3-cat5-gf2-shorter-ct",
	"mqom3-cat5-gf2-shorter-ot",
	// QR-UOV and SDitH - NIST Additional Digital Signature Schemes Round 3 candidates
	// (NIST IR 8610). Added with the liboqs 0.17.0 upgrade (founder decision 2026-12-11).
	// Same posture as MQOM: status NIST_DRAFT, extended pool only, time-bounded DraftOptIn.
	// Sources: https://csrc.nist.gov/Projects/pqc-dig-sig/round-3-additional-signatures
	// and https://csrc.nist.gov/pubs/ir/8610/final (candidate list) and the liboqs 0.17.0
	// docs/algorithms/sig/qruov.yml and sdith.yml (nist-round 3, claimed levels), verified 2026-12-11.
	"qruov-1q7l10-aes",
	"qruov-1q7l10-shake",
	"qruov-1q31l3-aes",
	"qruov-1q31l3-shake",
	"qruov-1q31l10-aes",
	"qruov-1q31l10-shake",
	"qruov-1q127l3-aes",
	"qruov-1q127l3-shake",
	"qruov-1q127l10-aes",
	"qruov-1q127l10-shake",
	"qruov-3q7l10-aes",
	"qruov-3q7l10-shake",
	"qruov-3q31l3-aes",
	"qruov-3q31l3-shake",
	"qruov-3q31l10-aes",
	"qruov-3q31l10-shake",
	"qruov-3q127l3-aes",
	"qruov-3q127l3-shake",
	"qruov-3q127l10-aes",
	"qruov-3q127l10-shake",
	"qruov-5q7l10-aes",
	"qruov-5q7l10-shake",
	"qruov-5q31l3-aes",
	"qruov-5q31l3-shake",
	"qruov-5q31l10-aes",
	"qruov-5q31l10-shake",
	"qruov-5q127l3-aes",
	"qruov-5q127l3-shake",
	"qruov-5q127l10-aes",
	"qruov-5q127l10-shake",
	"sdith3-l1-gf2-short",
	"sdith3-l1-gf2-short-cipherpow",
	"sdith3-l1-gf2-fast",
	"sdith3-l1-gf2-fast-cipherpow",
	"sdith3-l3-gf2-short",
	"sdith3-l3-gf2-short-cipherpow",
	"sdith3-l3-gf2-fast",
	"sdith3-l3-gf2-fast-cipherpow",
	"sdith3-l5-gf2-short",
	"sdith3-l5-gf2-short-cipherpow",
	"sdith3-l5-gf2-fast",
	"sdith3-l5-gf2-fast-cipherpow",
] as const;
export type PqcSignatureAlgorithm = (typeof PQC_SIGNATURE_ALGORITHMS)[number];

/**
 * Ascon lightweight symmetric family (NIST SP 800-232, final 2025-08-13).
 *
 * These are symmetric AEAD / hash / XOF primitives, NOT post-quantum KEMs or
 * signatures, so they are kept in their own list and are deliberately absent from
 * PQC_KEM_ALGORITHMS / PQC_SIGNATURE_ALGORITHMS and from the 69-algorithm PQC
 * catalog count. They are tagged `lightweight`, OFF by default in policy tiers,
 * and opt-in for constrained (IoT / OT) use. Verified against the official NIST
 * KATs; implemented in packages/cryptography/src/ascon. Not CMVP validated.
 * Source: https://csrc.nist.gov/pubs/sp/800/232/final (verified 2026-11-05).
 */
export const ASCON_LIGHTWEIGHT_ALGORITHMS = [
	"ascon-aead128",
	"ascon-hash256",
	"ascon-xof128",
	"ascon-cxof128",
] as const;
export type AsconLightweightAlgorithm = (typeof ASCON_LIGHTWEIGHT_ALGORITHMS)[number];

/** Tag for the Ascon family; `lightweight` per SP 800-232 (constrained devices). */
export const ASCON_ALGORITHM_TAG = "lightweight" as const;

/** Ascon is opt-in: never enabled by default in any policy tier. */
export const ASCON_ENABLED_BY_DEFAULT = false;

export function isAsconLightweightAlgorithm(value: string): value is AsconLightweightAlgorithm {
	return (ASCON_LIGHTWEIGHT_ALGORITHMS as readonly string[]).includes(value);
}

export function isPqcKemAlgorithm(value: string): value is PqcKemAlgorithm {
	return (PQC_KEM_ALGORITHMS as readonly string[]).includes(value);
}

export function isPqcSignatureAlgorithm(value: string): value is PqcSignatureAlgorithm {
	return (PQC_SIGNATURE_ALGORITHMS as readonly string[]).includes(value);
}

/**
 * Check if a value is one of the core NIST-finalized KEM algorithms.
 */
export function isCoreKemAlgorithm(value: string): boolean {
	return (PQC_CORE_KEM_ALGORITHMS as readonly string[]).includes(value);
}

/**
 * Check if a value is one of the core NIST-finalized signature algorithms.
 */
export function isCoreSignatureAlgorithm(value: string): boolean {
	return (PQC_CORE_SIGNATURE_ALGORITHMS as readonly string[]).includes(value);
}

/**
 * Whether an algorithm is pre-standard: NIST has selected or drafted it but has
 * not published a final standard for it. This is the single truthful gate for
 * keeping pre-standard algorithms out of any tier or posture that claims to be
 * standardized-only.
 *
 * As of STANDARDS_BASELINE_VERIFIED_AT (see algorithm-lifecycle.ts, verified
 * against csrc.nist.gov) this is true for Falcon / FN-DSA (FIPS 206 Initial
 * Public Draft, submitted August 2025, final expected 2026-2027) and for the
 * HQC parameter sets (NIST-selected March 2025, draft standard pending), as
 * well as every other NIST_DRAFT entry. It derives from
 * ALGORITHM_LIFECYCLE_REGISTRY so the classification cannot drift from the
 * dated lifecycle metadata.
 *
 * An unknown identifier is treated as pre-standard (fail closed): an algorithm
 * NIST has not finalized must never be admitted to a standardized-only tier.
 * Classical finalized algorithms (for example RSA or ECDSA) are standardized -
 * their quantum-deprecation is a separate axis handled by
 * isAlgorithmDeprecated - so they are not reported as pre-standard here.
 */
export function isPreStandardPqcAlgorithm(value: string): boolean {
	const lifecycle = getAlgorithmLifecycle(value);
	if (!lifecycle) return true;
	return lifecycle.status === "NIST_DRAFT";
}

export type PqcAlgorithmKind = "kem" | "signature";

export function getPqcAlgorithmKind(algorithm: PqcAlgorithm): PqcAlgorithmKind {
	return isPqcKemAlgorithm(algorithm) ? "kem" : "signature";
}

export function listPqcAlgorithmsByKind(kind: PqcAlgorithmKind): readonly PqcAlgorithm[] {
	return kind === "kem" ? PQC_KEM_ALGORITHMS : PQC_SIGNATURE_ALGORITHMS;
}
