/**
 * liboqs 0.17.0 catalog proof (founder decision 2026-12-11).
 *
 * - Classic McEliece is retired: liboqs 0.17.0 builds it OFF by default and
 *   removes it in 0.18.0, NIST did not select it (NIST IR 8545), and BSI advises
 *   against it for new developments (2026-10-01). No QNSI name may resolve.
 * - SNOVA moved to its NIST round-3 parameter sets. The 12 round-2 identifiers no
 *   longer exist in liboqs 0.17.0 (src/sig/sig.h), so they must not resolve, and
 *   the 18 round-3 sets carry the claimed NIST level from liboqs 0.17.0
 *   docs/algorithms/sig/snova.yml.
 *
 * Source: https://github.com/open-quantum-safe/liboqs/releases/tag/0.17.0
 */
import { describe, expect, it } from "vitest";

import { getAlgorithmLifecycle } from "./algorithm-lifecycle.js";
import {
	isPqcKemAlgorithm,
	isPqcSignatureAlgorithm,
	isPreStandardPqcAlgorithm,
} from "./algorithm-registry.js";
import { getPqcFipsFamily, toNistAlgorithmName } from "./pqc-standards.js";

const SNOVA_ROUND3 = (["i", "iii", "v"] as const).flatMap((tier) =>
	(["k", "b", "s"] as const).flatMap((variant) =>
		(["", "-aes"] as const).map((aes) => ({
			id: `snova-${tier}-${variant}${aes}` as const,
			label: `SNOVA-${tier.toUpperCase()}-${variant.toUpperCase()}${aes.toUpperCase()}`,
			level: tier === "i" ? 1 : tier === "iii" ? 3 : 5,
		})),
	),
);

describe("liboqs 0.17.0 catalog", () => {
	it("retires every Classic McEliece name", () => {
		for (const id of [
			"mceliece-348864",
			"mceliece-460896",
			"mceliece-6688128",
			"mceliece-6960119",
			"mceliece-8192128",
		]) {
			expect(isPqcKemAlgorithm(id)).toBe(false);
			expect(getAlgorithmLifecycle(id)).toBeNull();
		}
	});

	it("registers the 18 SNOVA round-3 sets as draft signatures at their claimed level", () => {
		expect(SNOVA_ROUND3).toHaveLength(18);
		for (const { id, label, level } of SNOVA_ROUND3) {
			expect(isPqcSignatureAlgorithm(id)).toBe(true);
			expect(isPreStandardPqcAlgorithm(id)).toBe(true);
			const lifecycle = getAlgorithmLifecycle(id);
			expect(lifecycle?.status).toBe("NIST_DRAFT");
			expect(lifecycle?.securityLevel).toBe(level);
			expect(lifecycle?.name).toBe(label);
			expect(getPqcFipsFamily(id)).toBe("SNOVA");
			expect(toNistAlgorithmName(id)).toBe(label);
		}
	});

	it("no longer resolves the SNOVA round-2 identifiers liboqs 0.17.0 removed", () => {
		for (const id of ["snova-24-5-4", "snova-24-5-4-shake-esk", "snova-37-17-2", "snova-29-6-5"]) {
			expect(isPqcSignatureAlgorithm(id)).toBe(false);
			expect(getAlgorithmLifecycle(id)).toBeNull();
		}
	});
});
