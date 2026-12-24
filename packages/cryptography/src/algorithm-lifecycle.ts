/**
 * Algorithm Lifecycle Registry
 *
 * Canonical source of truth for all cryptographic algorithm metadata including
 * NIST lifecycle status, deprecation dates, security levels, and replacement paths.
 * Used by crypto-inventory-service (migration planner) and edge-gateway (attestation).
 *
 * Updated per FIPS 203, 204, 205 (August 2024), FIPS 206 (not yet published), HQC selection (March 2025, NIST IR 8545; standard not yet published).
 */

/**
 * Algorithm lifecycle status per NIST standards.
 */
export type AlgorithmLifecycleStatus =
	| "NIST_FINAL" // FIPS 203/204/205 finalized
	| "NIST_DRAFT" // Under NIST review
	| "REGIONAL_FINAL" // Final under a national standards body, not NIST. Opt-in only, never a default.
	| "DEPRECATED" // Scheduled for removal (quantum-vulnerable)
	| "FORBIDDEN" // Not allowed
	| "CLASSICAL"; // Pre-quantum, still accepted with caveats

/**
 * Full algorithm metadata with NIST lifecycle tracking.
 */
export interface AlgorithmLifecycleMetadata {
	readonly name: string;
	readonly type: "kem" | "signature" | "symmetric" | "hash";
	readonly status: AlgorithmLifecycleStatus;
	readonly nistStandard?: string;
	readonly securityLevel: number; // NIST security level (0-5)
	readonly deprecationDate?: string; // ISO date when algorithm becomes forbidden
	readonly removalDate?: string; // ISO date NIST removes it from its standards (IR 8547)
	readonly replacementAlgorithm?: string;
	/**
	 * Where a non-final algorithm sits in the NIST process as of
	 * {@link STANDARDS_BASELINE_VERIFIED_AT}. Required for every NIST_DRAFT entry
	 * so "draft" never hides which round or selection it belongs to.
	 */
	readonly processStage?: string;
	/**
	 * ISO 3166-1 alpha-3 jurisdiction in lower case, the same form as a Workspace ID prefix
	 * (`kor`, `deu`, `usa`). Required for every REGIONAL_FINAL entry.
	 */
	readonly jurisdiction?: string;
	/** The body that standardised a REGIONAL_FINAL algorithm, e.g. `KpqC`. Required for REGIONAL_FINAL. */
	readonly standardsBody?: string;
	/**
	 * Stateful signature scheme (SP 800-208): signing consumes a one-time key
	 * index and the private key must be advanced atomically. Such a scheme can be
	 * verified without any state, but must never be selected as a general-purpose
	 * signing algorithm, so policy keeps it in its own family.
	 */
	readonly stateful?: boolean;
}

/**
 * Date the registry's standards statuses were last reconciled against the
 * published NIST process. Claims about draft/round status are time-sensitive:
 * bump this and re-verify against csrc.nist.gov before repeating them.
 */
export const STANDARDS_BASELINE_VERIFIED_AT = "2026-12-20";

/**
 * NIST IR 8547 transition schedule for quantum-vulnerable algorithms.
 *
 * IR 8547 was published as a FINAL report in October 2026 (NIST IR 8547,
 * doi:10.6028/NIST.IR.8547). The two general dates are unchanged from the
 * November 2024 initial public draft: deprecate after 2030, disallow after 2035.
 *
 * The final report also states that the 2030-2035 window does NOT move the
 * earlier federal deadlines that sit alongside it:
 *   - high value assets, high impact systems and other highly sensitive
 *     federal systems: PQC key establishment by 2030-12-31 and digital
 *     signatures by 2031-12-31 (EO 14412 + OMB M-26-15);
 *   - TLS 1.3 support by 2030-01-02 (EO 14306 + OMB M-26-15);
 *   - symmetric primitives at the 112-bit level are disallowed in 2030.
 *
 * Encoded once here so every classical entry carries the same schedule and the
 * whole schedule moves with one edit if NIST revises it.
 */
export const NIST_IR_8547 = {
	status: "final",
	published: "2026-10-27",
	deprecationDate: "2030-01-01",
	removalDate: "2035-01-01",
	highValueAssetKeyEstablishmentDeadline: "2030-12-31",
	highValueAssetSignatureDeadline: "2031-12-31",
	tls13SupportDeadline: "2030-01-02",
} as const;

/**
 * NIST PQC Algorithm Lifecycle Registry.
 *
 * Keys are normalized algorithm identifiers (lowercase, hyphens).
 * Both services (edge-gateway, crypto-inventory-service) MUST use this as canonical source.
 */
export const ALGORITHM_LIFECYCLE_REGISTRY: Readonly<Record<string, AlgorithmLifecycleMetadata>> = {
	// ─── KEM Algorithms (FIPS 203 - ML-KEM) ────────────────────────────
	"kyber-512": {
		name: "ML-KEM-512",
		type: "kem",
		status: "NIST_FINAL",
		nistStandard: "FIPS 203",
		securityLevel: 1,
	},
	"kyber-768": {
		name: "ML-KEM-768",
		type: "kem",
		status: "NIST_FINAL",
		nistStandard: "FIPS 203",
		securityLevel: 3,
	},
	"kyber-1024": {
		name: "ML-KEM-1024",
		type: "kem",
		status: "NIST_FINAL",
		nistStandard: "FIPS 203",
		securityLevel: 5,
	},

	// ─── Signature Algorithms (FIPS 204 - ML-DSA) ──────────────────────
	"dilithium-2": {
		name: "ML-DSA-44",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 204",
		securityLevel: 2,
	},
	"dilithium-3": {
		name: "ML-DSA-65",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 204",
		securityLevel: 3,
	},
	"dilithium-5": {
		name: "ML-DSA-87",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 204",
		securityLevel: 5,
	},

	// ─── SPHINCS+ (FIPS 205 - SLH-DSA) ─────────────────────────────────
	// All 12 parameter sets: SHA-2 / SHAKE x 128 / 192 / 256 x fast / small.
	// Security level comes from the parameter-set suffix (128 -> 1, 192 -> 3,
	// 256 -> 5); the fast/small axis only trades signature size against signing
	// time and does not change the NIST category. Omitting any set here makes it
	// invisible to level-based policy checks (it would floor at 0), so the full
	// matrix is tracked even though only the 256-bit sets are production defaults.
	"sphincs-sha2-128f-simple": {
		name: "SLH-DSA-SHA2-128f",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 1,
	},
	"sphincs-sha2-128s-simple": {
		name: "SLH-DSA-SHA2-128s",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 1,
	},
	"sphincs-sha2-192f-simple": {
		name: "SLH-DSA-SHA2-192f",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 3,
	},
	"sphincs-sha2-192s-simple": {
		name: "SLH-DSA-SHA2-192s",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 3,
	},
	"sphincs-sha2-256f-simple": {
		name: "SLH-DSA-SHA2-256f",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 5,
	},
	"sphincs-sha2-256s-simple": {
		name: "SLH-DSA-SHA2-256s",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 5,
	},
	"sphincs-shake-128f-simple": {
		name: "SLH-DSA-SHAKE-128f",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 1,
	},
	"sphincs-shake-128s-simple": {
		name: "SLH-DSA-SHAKE-128s",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 1,
	},
	"sphincs-shake-192f-simple": {
		name: "SLH-DSA-SHAKE-192f",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 3,
	},
	"sphincs-shake-192s-simple": {
		name: "SLH-DSA-SHAKE-192s",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 3,
	},
	"sphincs-shake-256f-simple": {
		name: "SLH-DSA-SHAKE-256f",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 5,
	},
	"sphincs-shake-256s-simple": {
		name: "SLH-DSA-SHAKE-256s",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "FIPS 205",
		securityLevel: 5,
	},

	// ─── FN-DSA / Falcon (FIPS 206 - not yet published) ──
	"falcon-512": {
		name: "FN-DSA-512",
		type: "signature",
		status: "NIST_DRAFT",
		nistStandard: "FIPS 206 (not yet published)",
		processStage: "FIPS 206 not yet published; FN-DSA standardization underway",
		securityLevel: 1,
	},
	"falcon-1024": {
		name: "FN-DSA-1024",
		type: "signature",
		status: "NIST_DRAFT",
		nistStandard: "FIPS 206 (not yet published)",
		processStage: "FIPS 206 not yet published; FN-DSA standardization underway",
		securityLevel: 5,
	},

	// ─── HQC (NIST selected March 2025, NIST IR 8545; standard not yet published) ───
	// NIST status only. QNSI never offers HQC (founder decision 2026-07-08); it is
	// refused by crypto-policy DISABLED_KEM_ALGORITHMS and liboqs.ts.
	"hqc-128": {
		name: "HQC-128",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "NIST-selected backup KEM (March 2025); draft standard pending",
		securityLevel: 1,
	},
	"hqc-192": {
		name: "HQC-192",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "NIST-selected backup KEM (March 2025); draft standard pending",
		securityLevel: 3,
	},
	"hqc-256": {
		name: "HQC-256",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "NIST-selected backup KEM (March 2025); draft standard pending",
		securityLevel: 5,
	},

	// ─── NIST Round 4 / additional-signature candidates ────────────────
	// Every algorithm admitted by a crypto policy tier must carry a level here,
	// otherwise level-based checks floor it at 0. These entries mirror the
	// full 69-algorithm offered catalog (`SUPPORTED_KEM_ALGORITHMS` /
	// `SUPPORTED_SIGNATURE_ALGORITHMS`), plus the three disabled HQC identifiers
	// above, which keep a NIST status entry for classification only. Guarded by
	// `algorithm-lifecycle.test.ts` plus the tier-policy parity test.
	"bike-l1": {
		name: "BIKE-L1",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "NIST Round 4, not selected (NIST IR 8545)",
		securityLevel: 1,
	},
	"bike-l3": {
		name: "BIKE-L3",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "NIST Round 4, not selected (NIST IR 8545)",
		securityLevel: 3,
	},
	"bike-l5": {
		name: "BIKE-L5",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "NIST Round 4, not selected (NIST IR 8545)",
		securityLevel: 5,
	},
	"frodokem-640-aes": {
		name: "FrodoKEM-640-AES",
		type: "kem",
		status: "NIST_DRAFT",
		processStage:
			"Not selected by NIST; standardized in ISO/IEC 18033-2:2006/Amd 2:2026 and recommended in BSI TR-02102-1 (2026-01)",
		securityLevel: 1,
	},
	"frodokem-640-shake": {
		name: "FrodoKEM-640-SHAKE",
		type: "kem",
		status: "NIST_DRAFT",
		processStage:
			"Not selected by NIST; standardized in ISO/IEC 18033-2:2006/Amd 2:2026 and recommended in BSI TR-02102-1 (2026-01)",
		securityLevel: 1,
	},
	"frodokem-976-aes": {
		name: "FrodoKEM-976-AES",
		type: "kem",
		status: "NIST_DRAFT",
		processStage:
			"Not selected by NIST; standardized in ISO/IEC 18033-2:2006/Amd 2:2026 and recommended in BSI TR-02102-1 (2026-01)",
		securityLevel: 3,
	},
	"frodokem-976-shake": {
		name: "FrodoKEM-976-SHAKE",
		type: "kem",
		status: "NIST_DRAFT",
		processStage:
			"Not selected by NIST; standardized in ISO/IEC 18033-2:2006/Amd 2:2026 and recommended in BSI TR-02102-1 (2026-01)",
		securityLevel: 3,
	},
	"frodokem-1344-aes": {
		name: "FrodoKEM-1344-AES",
		type: "kem",
		status: "NIST_DRAFT",
		processStage:
			"Not selected by NIST; standardized in ISO/IEC 18033-2:2006/Amd 2:2026 and recommended in BSI TR-02102-1 (2026-01)",
		securityLevel: 5,
	},
	"frodokem-1344-shake": {
		name: "FrodoKEM-1344-SHAKE",
		type: "kem",
		status: "NIST_DRAFT",
		processStage:
			"Not selected by NIST; standardized in ISO/IEC 18033-2:2006/Amd 2:2026 and recommended in BSI TR-02102-1 (2026-01)",
		securityLevel: 5,
	},
	"ntru-hps-2048-509": {
		name: "NTRU-HPS-2048-509",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "Not selected for NIST standardization; supported for algorithmic diversity",
		securityLevel: 1,
	},
	"ntru-hps-2048-677": {
		name: "NTRU-HPS-2048-677",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "Not selected for NIST standardization; supported for algorithmic diversity",
		securityLevel: 3,
	},
	"ntru-hps-4096-821": {
		name: "NTRU-HPS-4096-821",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "Not selected for NIST standardization; supported for algorithmic diversity",
		securityLevel: 5,
	},
	"ntru-hps-4096-1229": {
		name: "NTRU-HPS-4096-1229",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "Not selected for NIST standardization; supported for algorithmic diversity",
		securityLevel: 5,
	},
	"ntru-hrss-701": {
		name: "NTRU-HRSS-701",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "Not selected for NIST standardization; supported for algorithmic diversity",
		securityLevel: 3,
	},
	"ntru-hrss-1373": {
		name: "NTRU-HRSS-1373",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "Not selected for NIST standardization; supported for algorithmic diversity",
		securityLevel: 5,
	},
	sntrup761: {
		name: "sntrup761",
		type: "kem",
		status: "NIST_DRAFT",
		processStage: "Not selected for NIST standardization; supported for algorithmic diversity",
		securityLevel: 3,
	},
	"mayo-1": {
		name: "MAYO-1",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"mayo-2": {
		name: "MAYO-2",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"mayo-3": {
		name: "MAYO-3",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 3,
	},
	"mayo-5": {
		name: "MAYO-5",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 5,
	},
	// CROSS removed by HEOSSI product decision (2026-11-04): QNSI has no external
	// tenants requiring it. CROSS was a NIST Post-Quantum Additional Digital
	// Signature Schemes (onramp) Round 2 candidate (code-based, NIST IR 8528); it is
	// not NIST-standardized and was never a QNSI default or an enforced tier
	// algorithm. NIST IR 8610 (May 2026) selected nine Round 3 candidates and CROSS
	// is not among them. QNSI chooses not to carry a pre-standard onramp candidate.
	// The earlier registry entries cited IR 8545 as evidence for "not advanced to
	// Round 3"; that citation was incorrect (IR 8545 is the main-track 4th-round
	// report and never covered CROSS), so the entries are removed rather than
	// corrected in place. The correct source for the Round 3 list is IR 8610.
	// Sources: https://csrc.nist.gov/pubs/ir/8610/final and
	// https://csrc.nist.gov/projects/pqc-dig-sig/round-3-additional-signatures
	// (verified 2026-11-20).
	"ov-Is": {
		name: "OV-Is",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"ov-Ip": {
		name: "OV-Ip",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"ov-III": {
		name: "OV-III",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 3,
	},
	"ov-V": {
		name: "OV-V",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 5,
	},
	"ov-Is-pkc": {
		name: "OV-Is-pkc",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"ov-Ip-pkc": {
		name: "OV-Ip-pkc",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"ov-III-pkc": {
		name: "OV-III-pkc",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 3,
	},
	"ov-V-pkc": {
		name: "OV-V-pkc",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 5,
	},
	"ov-Is-pkc-skc": {
		name: "OV-Is-pkc-skc",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"ov-Ip-pkc-skc": {
		name: "OV-Ip-pkc-skc",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"ov-III-pkc-skc": {
		name: "OV-III-pkc-skc",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 3,
	},
	"ov-V-pkc-skc": {
		name: "OV-V-pkc-skc",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 5,
	},
	"snova-i-k": {
		name: "SNOVA-I-K",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"snova-i-k-aes": {
		name: "SNOVA-I-K-AES",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"snova-i-b": {
		name: "SNOVA-I-B",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"snova-i-b-aes": {
		name: "SNOVA-I-B-AES",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"snova-i-s": {
		name: "SNOVA-I-S",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"snova-i-s-aes": {
		name: "SNOVA-I-S-AES",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 1,
	},
	"snova-iii-k": {
		name: "SNOVA-III-K",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 3,
	},
	"snova-iii-k-aes": {
		name: "SNOVA-III-K-AES",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 3,
	},
	"snova-iii-b": {
		name: "SNOVA-III-B",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 3,
	},
	"snova-iii-b-aes": {
		name: "SNOVA-III-B-AES",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 3,
	},
	"snova-iii-s": {
		name: "SNOVA-III-S",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 3,
	},
	"snova-iii-s-aes": {
		name: "SNOVA-III-S-AES",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 3,
	},
	"snova-v-k": {
		name: "SNOVA-V-K",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 5,
	},
	"snova-v-k-aes": {
		name: "SNOVA-V-K-AES",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 5,
	},
	"snova-v-b": {
		name: "SNOVA-V-B",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 5,
	},
	"snova-v-b-aes": {
		name: "SNOVA-V-B-AES",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 5,
	},
	"snova-v-s": {
		name: "SNOVA-V-S",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 5,
	},
	"snova-v-s-aes": {
		name: "SNOVA-V-S-AES",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (NIST IR 8610, May 2026)",
		securityLevel: 5,
	},

	// ─── MQOM (NIST Additional Signatures Round 3 candidate) ────────────
	// MQOM (MQ on my Mind) advanced to Round 3 of the NIST Additional Digital
	// Signature Schemes process (NIST IR 8610, candidate list announced
	// 2026-05-14). Multivariate-quadratic based. The pinned liboqs 0.17.0 build
	// carries the MQOM v3 round-3 implementation (mqom3_*; v3 is not compatible
	// with the v2 sets liboqs 0.16.0 carried, which liboqs removed). Claimed NIST
	// category per the liboqs 0.17.0 docs/algorithms/sig/mqom.yml: cat1 -> 1,
	// cat3 -> 3, cat5 -> 5. Status NIST_DRAFT so it stays in the extended pool only
	// and needs a time-bounded DraftOptIn.
	// Sources:
	//   https://csrc.nist.gov/Projects/pqc-dig-sig/round-3-additional-signatures
	//   https://csrc.nist.gov/pubs/ir/8610/final
	//   https://github.com/open-quantum-safe/liboqs/releases/tag/0.17.0
	// (verified 2026-12-11).
	"mqom3-cat1-gf16-fast-ct": {
		name: "MQOM3-cat1-gf16-fast-ct",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"mqom3-cat1-gf16-fast-ot": {
		name: "MQOM3-cat1-gf16-fast-ot",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"mqom3-cat1-gf16-short-ct": {
		name: "MQOM3-cat1-gf16-short-ct",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"mqom3-cat1-gf16-short-ot": {
		name: "MQOM3-cat1-gf16-short-ot",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"mqom3-cat1-gf2-shorter-ct": {
		name: "MQOM3-cat1-gf2-shorter-ct",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"mqom3-cat1-gf2-shorter-ot": {
		name: "MQOM3-cat1-gf2-shorter-ot",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"mqom3-cat3-gf16-fast-ct": {
		name: "MQOM3-cat3-gf16-fast-ct",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"mqom3-cat3-gf16-fast-ot": {
		name: "MQOM3-cat3-gf16-fast-ot",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"mqom3-cat3-gf16-short-ct": {
		name: "MQOM3-cat3-gf16-short-ct",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"mqom3-cat3-gf16-short-ot": {
		name: "MQOM3-cat3-gf16-short-ot",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"mqom3-cat3-gf2-shorter-ct": {
		name: "MQOM3-cat3-gf2-shorter-ct",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"mqom3-cat3-gf2-shorter-ot": {
		name: "MQOM3-cat3-gf2-shorter-ot",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"mqom3-cat5-gf16-fast-ct": {
		name: "MQOM3-cat5-gf16-fast-ct",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"mqom3-cat5-gf16-fast-ot": {
		name: "MQOM3-cat5-gf16-fast-ot",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"mqom3-cat5-gf16-short-ct": {
		name: "MQOM3-cat5-gf16-short-ct",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"mqom3-cat5-gf16-short-ot": {
		name: "MQOM3-cat5-gf16-short-ot",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"mqom3-cat5-gf2-shorter-ct": {
		name: "MQOM3-cat5-gf2-shorter-ct",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"mqom3-cat5-gf2-shorter-ot": {
		name: "MQOM3-cat5-gf2-shorter-ot",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	// ─── QR-UOV and SDitH (NIST Additional Signatures Round 3 candidates) ───
	// Both advanced to Round 3 of the NIST Additional Digital Signature Schemes
	// process (NIST IR 8610, May 2026) and ship in liboqs 0.17.0 (QR-UOV new; SDitH
	// as its round-3 SDitH3 sets). Added by founder decision 2026-12-11. Claimed NIST
	// category from the liboqs 0.17.0 qruov.yml and sdith.yml. Status NIST_DRAFT:
	// extended pool only, time-bounded DraftOptIn, never a default.
	// Sources:
	//   https://csrc.nist.gov/Projects/pqc-dig-sig/round-3-additional-signatures
	//   https://csrc.nist.gov/pubs/ir/8610/final
	//   https://github.com/open-quantum-safe/liboqs/releases/tag/0.17.0
	// (verified 2026-12-11).
	"qruov-1q7l10-aes": {
		name: "QRUOV-1q7L10-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"qruov-1q7l10-shake": {
		name: "QRUOV-1q7L10-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"qruov-1q31l3-aes": {
		name: "QRUOV-1q31L3-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"qruov-1q31l3-shake": {
		name: "QRUOV-1q31L3-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"qruov-1q31l10-aes": {
		name: "QRUOV-1q31L10-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"qruov-1q31l10-shake": {
		name: "QRUOV-1q31L10-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"qruov-1q127l3-aes": {
		name: "QRUOV-1q127L3-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"qruov-1q127l3-shake": {
		name: "QRUOV-1q127L3-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"qruov-1q127l10-aes": {
		name: "QRUOV-1q127L10-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"qruov-1q127l10-shake": {
		name: "QRUOV-1q127L10-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"qruov-3q7l10-aes": {
		name: "QRUOV-3q7L10-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"qruov-3q7l10-shake": {
		name: "QRUOV-3q7L10-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"qruov-3q31l3-aes": {
		name: "QRUOV-3q31L3-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"qruov-3q31l3-shake": {
		name: "QRUOV-3q31L3-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"qruov-3q31l10-aes": {
		name: "QRUOV-3q31L10-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"qruov-3q31l10-shake": {
		name: "QRUOV-3q31L10-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"qruov-3q127l3-aes": {
		name: "QRUOV-3q127L3-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"qruov-3q127l3-shake": {
		name: "QRUOV-3q127L3-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"qruov-3q127l10-aes": {
		name: "QRUOV-3q127L10-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"qruov-3q127l10-shake": {
		name: "QRUOV-3q127L10-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"qruov-5q7l10-aes": {
		name: "QRUOV-5q7L10-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"qruov-5q7l10-shake": {
		name: "QRUOV-5q7L10-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"qruov-5q31l3-aes": {
		name: "QRUOV-5q31L3-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"qruov-5q31l3-shake": {
		name: "QRUOV-5q31L3-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"qruov-5q31l10-aes": {
		name: "QRUOV-5q31L10-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"qruov-5q31l10-shake": {
		name: "QRUOV-5q31L10-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"qruov-5q127l3-aes": {
		name: "QRUOV-5q127L3-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"qruov-5q127l3-shake": {
		name: "QRUOV-5q127L3-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"qruov-5q127l10-aes": {
		name: "QRUOV-5q127L10-aes",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"qruov-5q127l10-shake": {
		name: "QRUOV-5q127L10-shake",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"sdith3-l1-gf2-short": {
		name: "SDitH3-L1-gf2-short",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"sdith3-l1-gf2-short-cipherpow": {
		name: "SDitH3-L1-gf2-short-cipherpow",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"sdith3-l1-gf2-fast": {
		name: "SDitH3-L1-gf2-fast",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"sdith3-l1-gf2-fast-cipherpow": {
		name: "SDitH3-L1-gf2-fast-cipherpow",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 1,
	},
	"sdith3-l3-gf2-short": {
		name: "SDitH3-L3-gf2-short",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"sdith3-l3-gf2-short-cipherpow": {
		name: "SDitH3-L3-gf2-short-cipherpow",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"sdith3-l3-gf2-fast": {
		name: "SDitH3-L3-gf2-fast",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"sdith3-l3-gf2-fast-cipherpow": {
		name: "SDitH3-L3-gf2-fast-cipherpow",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 3,
	},
	"sdith3-l5-gf2-short": {
		name: "SDitH3-L5-gf2-short",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"sdith3-l5-gf2-short-cipherpow": {
		name: "SDitH3-L5-gf2-short-cipherpow",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"sdith3-l5-gf2-fast": {
		name: "SDitH3-L5-gf2-fast",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},
	"sdith3-l5-gf2-fast-cipherpow": {
		name: "SDitH3-L5-gf2-fast-cipherpow",
		type: "signature",
		status: "NIST_DRAFT",
		processStage: "NIST Additional Signatures Round 3 candidate (May 2026)",
		securityLevel: 5,
	},

	// ─── Regional KpqC final algorithms (Korea): opt-in only, never a default ──
	// Standardised by the KpqC research group, not NIST. Names are the exact KpqC names.
	// Levels were read from each final specification on 2026-11-25; the rows, URLs and PDF
	// hashes are in docs/operations/evidence/kpqc-security-levels-2026-11-25.md. SMAUG-T,
	// HAETAE and AIMer state their category directly. The NTRU+ specification states none:
	// its levels are derived conservatively from its own estimates against Kyber512/768/1024
	// (FIPS 203 categories 1/3/5). Not offered: KMS and the policy boundary refuse them.
	// The KS standard is pending for all of them.
	"ntru+768": {
		name: "NTRU+768",
		type: "kem",
		status: "REGIONAL_FINAL",
		securityLevel: 1,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	"ntru+864": {
		name: "NTRU+864",
		type: "kem",
		status: "REGIONAL_FINAL",
		securityLevel: 3,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	"ntru+1152": {
		name: "NTRU+1152",
		type: "kem",
		status: "REGIONAL_FINAL",
		securityLevel: 5,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	"smaug-t1": {
		name: "SMAUG-T1",
		type: "kem",
		status: "REGIONAL_FINAL",
		securityLevel: 1,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	"smaug-t3": {
		name: "SMAUG-T3",
		type: "kem",
		status: "REGIONAL_FINAL",
		securityLevel: 3,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	"smaug-t5": {
		name: "SMAUG-T5",
		type: "kem",
		status: "REGIONAL_FINAL",
		securityLevel: 5,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	haetae2: {
		name: "HAETAE2",
		type: "signature",
		status: "REGIONAL_FINAL",
		securityLevel: 2,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	haetae3: {
		name: "HAETAE3",
		type: "signature",
		status: "REGIONAL_FINAL",
		securityLevel: 3,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	haetae5: {
		name: "HAETAE5",
		type: "signature",
		status: "REGIONAL_FINAL",
		securityLevel: 5,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	aimer128f: {
		name: "AIMer128f",
		type: "signature",
		status: "REGIONAL_FINAL",
		securityLevel: 1,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	aimer128s: {
		name: "AIMer128s",
		type: "signature",
		status: "REGIONAL_FINAL",
		securityLevel: 1,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	aimer192f: {
		name: "AIMer192f",
		type: "signature",
		status: "REGIONAL_FINAL",
		securityLevel: 3,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	aimer192s: {
		name: "AIMer192s",
		type: "signature",
		status: "REGIONAL_FINAL",
		securityLevel: 3,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	aimer256f: {
		name: "AIMer256f",
		type: "signature",
		status: "REGIONAL_FINAL",
		securityLevel: 5,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},
	aimer256s: {
		name: "AIMer256s",
		type: "signature",
		status: "REGIONAL_FINAL",
		securityLevel: 5,
		processStage: "KpqC final, KS pending",
		jurisdiction: "kor",
		standardsBody: "KpqC",
	},

	// ─── Classical Signature Algorithms (quantum-vulnerable) ────────────
	"rsa-2048": {
		name: "RSA-2048",
		type: "signature",
		status: "DEPRECATED",
		securityLevel: 0,
		deprecationDate: NIST_IR_8547.deprecationDate,
		removalDate: NIST_IR_8547.removalDate,
		replacementAlgorithm: "dilithium-3",
	},
	"rsa-4096": {
		name: "RSA-4096",
		type: "signature",
		status: "DEPRECATED",
		securityLevel: 0,
		deprecationDate: NIST_IR_8547.deprecationDate,
		removalDate: NIST_IR_8547.removalDate,
		replacementAlgorithm: "dilithium-3",
	},
	"ecdsa-p256": {
		name: "ECDSA-P256",
		type: "signature",
		status: "DEPRECATED",
		securityLevel: 0,
		deprecationDate: NIST_IR_8547.deprecationDate,
		removalDate: NIST_IR_8547.removalDate,
		replacementAlgorithm: "dilithium-3",
	},
	"ecdsa-p384": {
		name: "ECDSA-P384",
		type: "signature",
		status: "DEPRECATED",
		securityLevel: 0,
		deprecationDate: NIST_IR_8547.deprecationDate,
		removalDate: NIST_IR_8547.removalDate,
		replacementAlgorithm: "dilithium-3",
	},
	ed25519: {
		name: "Ed25519",
		type: "signature",
		status: "DEPRECATED",
		securityLevel: 0,
		deprecationDate: NIST_IR_8547.deprecationDate,
		removalDate: NIST_IR_8547.removalDate,
		replacementAlgorithm: "dilithium-3",
	},

	// ─── Classical KEM / Key Agreement (quantum-vulnerable) ─────────────
	"ecdh-p256": {
		name: "ECDH-P256",
		type: "kem",
		status: "DEPRECATED",
		securityLevel: 0,
		deprecationDate: NIST_IR_8547.deprecationDate,
		removalDate: NIST_IR_8547.removalDate,
		replacementAlgorithm: "kyber-768",
	},
	"ecdh-p384": {
		name: "ECDH-P384",
		type: "kem",
		status: "DEPRECATED",
		securityLevel: 0,
		deprecationDate: NIST_IR_8547.deprecationDate,
		removalDate: NIST_IR_8547.removalDate,
		replacementAlgorithm: "kyber-1024",
	},
	"dh-2048": {
		name: "DH-2048",
		type: "kem",
		status: "DEPRECATED",
		securityLevel: 0,
		deprecationDate: NIST_IR_8547.deprecationDate,
		removalDate: NIST_IR_8547.removalDate,
		replacementAlgorithm: "kyber-768",
	},
	"rsa-oaep-2048": {
		name: "RSA-OAEP-2048",
		type: "kem",
		status: "DEPRECATED",
		securityLevel: 0,
		deprecationDate: NIST_IR_8547.deprecationDate,
		removalDate: NIST_IR_8547.removalDate,
		replacementAlgorithm: "kyber-768",
	},

	// ─── Symmetric Algorithms (quantum-resistant) ───────────────────────
	"aes-256-gcm": {
		name: "AES-256-GCM",
		type: "symmetric",
		status: "NIST_FINAL",
		nistStandard: "FIPS 197",
		securityLevel: 5,
	},
	"aes-256-cbc": {
		name: "AES-256-CBC",
		type: "symmetric",
		status: "NIST_FINAL",
		nistStandard: "FIPS 197",
		securityLevel: 5,
	},
	"aes-128-gcm": {
		name: "AES-128-GCM",
		type: "symmetric",
		status: "CLASSICAL",
		nistStandard: "FIPS 197",
		securityLevel: 1,
	},
	"chacha20-poly1305": {
		name: "ChaCha20-Poly1305",
		type: "symmetric",
		status: "NIST_FINAL",
		securityLevel: 5,
	},

	// ─── Hash Algorithms ────────────────────────────────────────────────
	// NIST categories 2/4/5 are defined as "as hard as finding a collision" in
	// SHA-256/SHA-384/SHA-512 respectively (FIPS 203 §"Security strength"), so a
	// 256-bit digest is level 2, not level 3. Level 4 is only reachable through a
	// 384-bit hash: no FIPS 203/204/205 parameter set lands on level 4.
	"sha3-256": {
		name: "SHA3-256",
		type: "hash",
		status: "NIST_FINAL",
		nistStandard: "FIPS 202",
		securityLevel: 2,
	},
	"sha3-384": {
		name: "SHA3-384",
		type: "hash",
		status: "NIST_FINAL",
		nistStandard: "FIPS 202",
		securityLevel: 4,
	},
	"sha3-512": {
		name: "SHA3-512",
		type: "hash",
		status: "NIST_FINAL",
		nistStandard: "FIPS 202",
		securityLevel: 5,
	},
	"sha-256": {
		name: "SHA-256",
		type: "hash",
		status: "NIST_FINAL",
		nistStandard: "FIPS 180-4",
		securityLevel: 2,
	},
	"sha-384": {
		name: "SHA-384",
		type: "hash",
		status: "NIST_FINAL",
		nistStandard: "FIPS 180-4",
		securityLevel: 4,
	},
	"sha-512": {
		name: "SHA-512",
		type: "hash",
		status: "NIST_FINAL",
		nistStandard: "FIPS 180-4",
		securityLevel: 5,
	},

	// ─── SP 800-208 stateful hash-based signatures (LMS / XMSS) ─────────
	// Verification only. liboqs gates stateful key generation and signing behind
	// OQS_HAZARDOUS_EXPERIMENTAL_ENABLE_SIG_STFL_KEY_SIG_GEN because index reuse
	// breaks the scheme, and the platform has no durable signing state yet.
	// Security levels per SP 800-208: SHA-256/192 -> category 3, SHA-256 -> 5.
	"lms-sha256-h5-w1": {
		name: "LMS_SHA256_H5_W1",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 5,
		stateful: true,
	},
	"lms-sha256-h5-w8": {
		name: "LMS_SHA256_H5_W8",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 5,
		stateful: true,
	},
	"lms-sha256-h10-w8": {
		name: "LMS_SHA256_H10_W8",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 5,
		stateful: true,
	},
	"lms-sha256-h15-w8": {
		name: "LMS_SHA256_H15_W8",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 5,
		stateful: true,
	},
	"lms-sha256-h20-w8": {
		name: "LMS_SHA256_H20_W8",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 5,
		stateful: true,
	},
	"lms-sha256-h25-w8": {
		name: "LMS_SHA256_H25_W8",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 5,
		stateful: true,
	},
	"xmss-sha2-10-192": {
		name: "XMSS-SHA2_10_192",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 3,
		stateful: true,
	},
	"xmss-sha2-16-192": {
		name: "XMSS-SHA2_16_192",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 3,
		stateful: true,
	},
	"xmss-sha2-20-192": {
		name: "XMSS-SHA2_20_192",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 3,
		stateful: true,
	},
	"xmss-sha2-10-256": {
		name: "XMSS-SHA2_10_256",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 5,
		stateful: true,
	},
	"xmss-sha2-16-256": {
		name: "XMSS-SHA2_16_256",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 5,
		stateful: true,
	},
	"xmss-sha2-20-256": {
		name: "XMSS-SHA2_20_256",
		type: "signature",
		status: "NIST_FINAL",
		nistStandard: "SP 800-208",
		securityLevel: 5,
		stateful: true,
	},
};

/**
 * Normalize an algorithm identifier for registry lookup.
 *
 * Registry keys keep the publisher casing (liboqs uses `OV-Is`, not `ov-is`), so
 * every lookup normalizes both the key and the query. Without the index below,
 * the 12 mixed-case UOV identifiers were unreachable and resolved as unknown
 * algorithms at enforcement time.
 */
export function normalizeAlgorithmId(algorithm: string): string {
	return algorithm.toLowerCase().replace(/_/g, "-").trim();
}

const NORMALIZED_LIFECYCLE_INDEX: Readonly<Record<string, AlgorithmLifecycleMetadata>> =
	Object.fromEntries(
		Object.entries(ALGORITHM_LIFECYCLE_REGISTRY).map(([id, meta]) => [
			normalizeAlgorithmId(id),
			meta,
		]),
	);

/**
 * Look up algorithm lifecycle metadata by identifier.
 * Returns null if the algorithm is unknown.
 */
export function getAlgorithmLifecycle(algorithm: string): AlgorithmLifecycleMetadata | null {
	const id = normalizeAlgorithmId(algorithm);
	// Own keys only: an inherited name such as "constructor" is not an algorithm.
	return Object.hasOwn(NORMALIZED_LIFECYCLE_INDEX, id)
		? (NORMALIZED_LIFECYCLE_INDEX[id] as AlgorithmLifecycleMetadata)
		: null;
}

/**
 * Check whether an algorithm is considered PQC-safe (NIST_FINAL or quantum-resistant symmetric).
 */
export function isAlgorithmPqcSafe(algorithm: string): boolean {
	const metadata = getAlgorithmLifecycle(algorithm);
	if (!metadata) return false;
	return metadata.status === "NIST_FINAL" || metadata.status === "NIST_DRAFT";
}

/**
 * Check whether an algorithm is deprecated or quantum-vulnerable.
 */
export function isAlgorithmDeprecated(algorithm: string): boolean {
	const metadata = getAlgorithmLifecycle(algorithm);
	if (!metadata) return false;
	return metadata.status === "DEPRECATED" || metadata.status === "FORBIDDEN";
}

/**
 * Whether a scheduled ISO date has been reached at instant `at`.
 * Exported pure so every branch (absent date, unparsable date, past, future)
 * is unit-testable - the transition schedule must never have dead branches.
 */
export function hasScheduleReached(isoDate: string | undefined, at: Date): boolean {
	if (!isoDate) return false;
	const when = Date.parse(isoDate);
	if (Number.isNaN(when)) return false;
	return at.getTime() >= when;
}

/**
 * Whether NIST's transition schedule (IR 8547) has removed the algorithm at the
 * given instant: deprecated after 2030, removed from the standards after 2035.
 * Distinct from {@link isAlgorithmDeprecated}, which reports the *declared*
 * status rather than the schedule. Every DEPRECATED/FORBIDDEN entry carries a
 * removalDate (registry invariant, guarded in tests), so the date alone decides.
 */
export function isAlgorithmRemovedAt(algorithm: string, at: Date): boolean {
	const metadata = getAlgorithmLifecycle(algorithm);
	if (!metadata) return false;
	return hasScheduleReached(metadata.removalDate, at);
}

/** Whether the algorithm is past its NIST deprecation date (IR 8547: 2030). */
export function isAlgorithmDeprecatedAt(algorithm: string, at: Date): boolean {
	const metadata = getAlgorithmLifecycle(algorithm);
	if (!metadata) return false;
	return hasScheduleReached(metadata.deprecationDate, at);
}

/**
 * List all algorithms filtered by lifecycle status.
 */
export function listAlgorithmsByStatus(
	status: AlgorithmLifecycleStatus,
): ReadonlyArray<{ id: string } & AlgorithmLifecycleMetadata> {
	return Object.entries(ALGORITHM_LIFECYCLE_REGISTRY)
		.filter(([, meta]) => meta.status === status)
		.map(([id, meta]) => ({ id, ...meta }));
}

/**
 * List all algorithms filtered by type.
 */
export function listAlgorithmsByType(
	type: AlgorithmLifecycleMetadata["type"],
): ReadonlyArray<{ id: string } & AlgorithmLifecycleMetadata> {
	return Object.entries(ALGORITHM_LIFECYCLE_REGISTRY)
		.filter(([, meta]) => meta.type === type)
		.map(([id, meta]) => ({ id, ...meta }));
}
