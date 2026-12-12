/**
 * QR-UOV and SDitH3: NIST Additional Digital Signature Schemes Round 3 candidates,
 * added with the liboqs 0.17.0 upgrade (founder decision 2026-12-11). They follow the
 * MQOM posture: registered, pre-standard, NIST_DRAFT (extended pool only), at the claimed
 * NIST level from the liboqs 0.17.0 qruov.yml and sdith.yml.
 */
import { describe, expect, it } from "vitest";

import { getAlgorithmLifecycle } from "./algorithm-lifecycle.js";
import {
	isPqcKemAlgorithm,
	isPqcSignatureAlgorithm,
	isPreStandardPqcAlgorithm,
} from "./algorithm-registry.js";
import { getPqcFipsFamily, toNistAlgorithmName } from "./pqc-standards.js";

const QRUOV = ([1, 3, 5] as const).flatMap((level) =>
	(["7l10", "31l3", "31l10", "127l3", "127l10"] as const).flatMap((shape) =>
		(["aes", "shake"] as const).map((hash) => ({
			id: `qruov-${level}q${shape}-${hash}` as const,
			label: `QRUOV-${level}q${shape.replace("l", "L")}-${hash}`,
			level,
			family: "QR-UOV",
		})),
	),
);

const SDITH = ([1, 3, 5] as const).flatMap((level) =>
	(["short", "fast"] as const).flatMap((variant) =>
		(["", "-cipherpow"] as const).map((suffix) => ({
			id: `sdith3-l${level}-gf2-${variant}${suffix}` as const,
			label: `SDitH3-L${level}-gf2-${variant}${suffix}`,
			level,
			family: "SDitH",
		})),
	),
);

describe("QR-UOV and SDitH3 round-3 candidates", () => {
	it("registers all 30 QR-UOV and 12 SDitH3 sets", () => {
		expect(QRUOV).toHaveLength(30);
		expect(SDITH).toHaveLength(12);
	});

	it("registers each set as a draft signature at its claimed level", () => {
		for (const { id, label, level, family } of [...QRUOV, ...SDITH]) {
			expect(isPqcSignatureAlgorithm(id)).toBe(true);
			expect(isPqcKemAlgorithm(id)).toBe(false);
			expect(isPreStandardPqcAlgorithm(id)).toBe(true);
			const lifecycle = getAlgorithmLifecycle(id);
			expect(lifecycle?.status).toBe("NIST_DRAFT");
			expect(lifecycle?.type).toBe("signature");
			expect(lifecycle?.securityLevel).toBe(level);
			expect(lifecycle?.name).toBe(label);
			expect(getPqcFipsFamily(id)).toBe(family);
			expect(toNistAlgorithmName(id)).toBe(label);
		}
	});
});
