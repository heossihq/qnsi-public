/**
 * MQOM additional-signature Round 3 registration proof (addendum item 1).
 *
 * MQOM (MQ on my Mind) advanced to Round 3 of the NIST Additional Digital
 * Signature Schemes process (NIST IR 8610, candidate list 2026-05-14) and is
 * available in the pinned liboqs 0.16.0 build. It is registered as a draft in
 * the extended pool only: it carries status NIST_DRAFT, its claimed NIST
 * category per parameter set, a MQOM standards family and NIST display label,
 * and it is reported as pre-standard so it can never satisfy a standardized
 * pool or become a default. FAEST, HAWK, QR-UOV, SDitH and SQIsign are Round 3
 * candidates that are NOT in the pinned liboqs 0.16.0 build, so they are
 * deliberately not registered (fail closed: unknown names resolve to null).
 *
 * Primary sources (verified 2026-11-05):
 *   https://csrc.nist.gov/Projects/pqc-dig-sig/round-3-additional-signatures
 *   https://csrc.nist.gov/pubs/ir/8610/final
 *   https://openquantumsafe.org/liboqs/algorithms/sig/mqom
 */
import { describe, expect, it } from "vitest";

import { getAlgorithmLifecycle } from "./algorithm-lifecycle.js";
import { isPqcSignatureAlgorithm, isPreStandardPqcAlgorithm } from "./algorithm-registry.js";
import { getPqcFipsFamily, getPqcFipsLabel, toNistAlgorithmName } from "./pqc-standards.js";

const MQOM_SETS = [
	{ id: "mqom2-cat1-gf16-fast-r3", level: 1, label: "MQOM2-cat1-gf16-fast-r3" },
	{ id: "mqom2-cat1-gf16-fast-r5", level: 1, label: "MQOM2-cat1-gf16-fast-r5" },
	{ id: "mqom2-cat1-gf16-short-r3", level: 1, label: "MQOM2-cat1-gf16-short-r3" },
	{ id: "mqom2-cat1-gf16-short-r5", level: 1, label: "MQOM2-cat1-gf16-short-r5" },
	{ id: "mqom2-cat3-gf16-fast-r3", level: 3, label: "MQOM2-cat3-gf16-fast-r3" },
	{ id: "mqom2-cat3-gf16-fast-r5", level: 3, label: "MQOM2-cat3-gf16-fast-r5" },
	{ id: "mqom2-cat3-gf16-short-r3", level: 3, label: "MQOM2-cat3-gf16-short-r3" },
	{ id: "mqom2-cat3-gf16-short-r5", level: 3, label: "MQOM2-cat3-gf16-short-r5" },
	{ id: "mqom2-cat5-gf16-fast-r3", level: 5, label: "MQOM2-cat5-gf16-fast-r3" },
	{ id: "mqom2-cat5-gf16-fast-r5", level: 5, label: "MQOM2-cat5-gf16-fast-r5" },
	{ id: "mqom2-cat5-gf16-short-r3", level: 5, label: "MQOM2-cat5-gf16-short-r3" },
	{ id: "mqom2-cat5-gf16-short-r5", level: 5, label: "MQOM2-cat5-gf16-short-r5" },
] as const;

describe("MQOM Round 3 additional-signature registration (item 1)", () => {
	it("registers all 12 MQOM parameter sets as PQC signatures", () => {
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

	it("does not register Round 3 candidates absent from the pinned liboqs 0.16.0 build", () => {
		for (const absent of ["faest-128f", "hawk-512", "qr-uov-Is", "sdith-128", "sqisign-i"]) {
			expect(isPqcSignatureAlgorithm(absent)).toBe(false);
			expect(getAlgorithmLifecycle(absent)).toBeNull();
		}
	});
});
