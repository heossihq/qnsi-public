/**
 * MQOM additional-signature Round 3 registration proof.
 *
 * MQOM (MQ on my Mind) advanced to Round 3 of the NIST Additional Digital
 * Signature Schemes process (NIST IR 8610, candidate list 2026-05-14). liboqs
 * 0.17.0 replaced the MQOM v2 sets with the incompatible MQOM v3 round-3 sets
 * (mqom3_*), so QNSI registers the 18 v3 sets and no v2 set. It is registered
 * as a draft in the extended pool only: status NIST_DRAFT, the claimed NIST
 * category per parameter set (liboqs 0.17.0 docs/algorithms/sig/mqom.yml), a
 * MQOM standards family and NIST display label, and it is reported as
 * pre-standard so it can never satisfy a standardized pool or become a default.
 * FAEST, HAWK and SQIsign are not in liboqs 0.17.0; QR-UOV and SDitH are in
 * liboqs 0.17.0 but QNSI does not offer them. None of these is registered (fail
 * closed: unknown names resolve to null).
 *
 * Primary sources (verified 2026-12-11):
 *   https://csrc.nist.gov/Projects/pqc-dig-sig/round-3-additional-signatures
 *   https://csrc.nist.gov/pubs/ir/8610/final
 *   https://github.com/open-quantum-safe/liboqs/releases/tag/0.17.0
 */
import { describe, expect, it } from "vitest";

import { getAlgorithmLifecycle } from "./algorithm-lifecycle.js";
import { isPqcSignatureAlgorithm, isPreStandardPqcAlgorithm } from "./algorithm-registry.js";
import { getPqcFipsFamily, getPqcFipsLabel, toNistAlgorithmName } from "./pqc-standards.js";

const MQOM_SETS = [
	{ id: "mqom3-cat1-gf16-fast-ct", level: 1, label: "MQOM3-cat1-gf16-fast-ct" },
	{ id: "mqom3-cat1-gf16-fast-ot", level: 1, label: "MQOM3-cat1-gf16-fast-ot" },
	{ id: "mqom3-cat1-gf16-short-ct", level: 1, label: "MQOM3-cat1-gf16-short-ct" },
	{ id: "mqom3-cat1-gf16-short-ot", level: 1, label: "MQOM3-cat1-gf16-short-ot" },
	{ id: "mqom3-cat1-gf2-shorter-ct", level: 1, label: "MQOM3-cat1-gf2-shorter-ct" },
	{ id: "mqom3-cat1-gf2-shorter-ot", level: 1, label: "MQOM3-cat1-gf2-shorter-ot" },
	{ id: "mqom3-cat3-gf16-fast-ct", level: 3, label: "MQOM3-cat3-gf16-fast-ct" },
	{ id: "mqom3-cat3-gf16-fast-ot", level: 3, label: "MQOM3-cat3-gf16-fast-ot" },
	{ id: "mqom3-cat3-gf16-short-ct", level: 3, label: "MQOM3-cat3-gf16-short-ct" },
	{ id: "mqom3-cat3-gf16-short-ot", level: 3, label: "MQOM3-cat3-gf16-short-ot" },
	{ id: "mqom3-cat3-gf2-shorter-ct", level: 3, label: "MQOM3-cat3-gf2-shorter-ct" },
	{ id: "mqom3-cat3-gf2-shorter-ot", level: 3, label: "MQOM3-cat3-gf2-shorter-ot" },
	{ id: "mqom3-cat5-gf16-fast-ct", level: 5, label: "MQOM3-cat5-gf16-fast-ct" },
	{ id: "mqom3-cat5-gf16-fast-ot", level: 5, label: "MQOM3-cat5-gf16-fast-ot" },
	{ id: "mqom3-cat5-gf16-short-ct", level: 5, label: "MQOM3-cat5-gf16-short-ct" },
	{ id: "mqom3-cat5-gf16-short-ot", level: 5, label: "MQOM3-cat5-gf16-short-ot" },
	{ id: "mqom3-cat5-gf2-shorter-ct", level: 5, label: "MQOM3-cat5-gf2-shorter-ct" },
	{ id: "mqom3-cat5-gf2-shorter-ot", level: 5, label: "MQOM3-cat5-gf2-shorter-ot" },
] as const;

describe("MQOM Round 3 additional-signature registration (item 1)", () => {
	it("registers all 18 MQOM v3 parameter sets as PQC signatures", () => {
		for (const { id } of MQOM_SETS) {
			expect(isPqcSignatureAlgorithm(id)).toBe(true);
		}
	});

	it("carries status draft and the claimed NIST category for each set", () => {
		for (const { id, level } of MQOM_SETS) {
			const lifecycle = getAlgorithmLifecycle(id);
			expect(lifecycle).not.toBeNull();
			expect(lifecycle?.status).toBe("NIST_DRAFT");
			expect(lifecycle?.type).toBe("signature");
			expect(lifecycle?.securityLevel).toBe(level);
			expect(lifecycle?.processStage).toContain("Round 3");
		}
	});

	it("is always reported as pre-standard, so it can never satisfy a standardized-only pool", () => {
		for (const { id } of MQOM_SETS) {
			expect(isPreStandardPqcAlgorithm(id)).toBe(true);
		}
	});

	it("maps to the MQOM standards family and a NIST display label", () => {
		for (const { id, label } of MQOM_SETS) {
			expect(getPqcFipsFamily(id)).toBe("MQOM");
			expect(getPqcFipsLabel(id)).toBe(label);
			expect(toNistAlgorithmName(id)).toBe(label);
		}
	});

	it("no longer registers the MQOM v2 sets that liboqs 0.17.0 removed", () => {
		for (const removed of [
			"mqom2-cat1-gf16-fast-r3",
			"mqom2-cat3-gf16-short-r5",
			"mqom2-cat5-gf16-fast-r5",
		]) {
			expect(isPqcSignatureAlgorithm(removed)).toBe(false);
			expect(getAlgorithmLifecycle(removed)).toBeNull();
		}
	});

	it("does not register Round 3 candidates QNSI does not offer", () => {
		for (const absent of ["faest-128f", "hawk-512", "sqisign-i"]) {
			expect(isPqcSignatureAlgorithm(absent)).toBe(false);
			expect(getAlgorithmLifecycle(absent)).toBeNull();
		}
	});
});
