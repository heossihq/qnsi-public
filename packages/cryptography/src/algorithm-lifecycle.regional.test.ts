/**
 * The KpqC final (Korean) entries in the lifecycle registry.
 *
 * The expected levels are the NIST security categories the KpqC designs target. Sources
 * are recorded beside the registry entries in algorithm-lifecycle.ts. These tests pin the
 * published names and categories, so a change to either is a deliberate review.
 */
import { describe, expect, it } from "vitest";
import { ALGORITHM_LIFECYCLE_REGISTRY, getAlgorithmLifecycle } from "./algorithm-lifecycle.js";

const KPQC_FINAL: Readonly<
	Record<string, { readonly type: "kem" | "signature"; readonly level: number }>
> = {
	"NTRU+768": { type: "kem", level: 1 },
	"NTRU+864": { type: "kem", level: 3 },
	"NTRU+1152": { type: "kem", level: 5 },
	"SMAUG-T1": { type: "kem", level: 1 },
	"SMAUG-T3": { type: "kem", level: 3 },
	"SMAUG-T5": { type: "kem", level: 5 },
	HAETAE2: { type: "signature", level: 2 },
	HAETAE3: { type: "signature", level: 3 },
	HAETAE5: { type: "signature", level: 5 },
	AIMer128f: { type: "signature", level: 1 },
	AIMer128s: { type: "signature", level: 1 },
	AIMer192f: { type: "signature", level: 3 },
	AIMer192s: { type: "signature", level: 3 },
	AIMer256f: { type: "signature", level: 5 },
	AIMer256s: { type: "signature", level: 5 },
};

describe("KpqC final registry entries", () => {
	it("contains exactly the 15 published variants as REGIONAL_FINAL, and nothing else", () => {
		const regional = Object.values(ALGORITHM_LIFECYCLE_REGISTRY)
			.filter((meta) => meta.status === "REGIONAL_FINAL")
			.map((meta) => meta.name)
			.sort();
		expect(regional).toEqual(Object.keys(KPQC_FINAL).sort());
	});

	it.each(Object.entries(KPQC_FINAL))(
		"%s is a KpqC regional algorithm for jurisdiction kor, KS pending",
		(name, expected) => {
			const meta = getAlgorithmLifecycle(name);
			expect(meta).toMatchObject({
				name,
				type: expected.type,
				status: "REGIONAL_FINAL",
				securityLevel: expected.level,
				processStage: "KpqC final, KS pending",
				jurisdiction: "kor",
				standardsBody: "KpqC",
			});
			// Not a NIST standard: no NIST citation is attached to a regional entry.
			expect(meta?.nistStandard).toBeUndefined();
		},
	);

	it("gives every regional entry a jurisdiction and a standards body", () => {
		for (const meta of Object.values(ALGORITHM_LIFECYCLE_REGISTRY)) {
			if (meta.status !== "REGIONAL_FINAL") continue;
			expect(meta.jurisdiction).toMatch(/^[a-z]{3}$/);
			expect(meta.standardsBody).toBeTruthy();
		}
	});

	it("looks the algorithms up by their exact published name, in any case", () => {
		expect(getAlgorithmLifecycle("NTRU+864")?.name).toBe("NTRU+864");
		expect(getAlgorithmLifecycle("ntru+864")?.name).toBe("NTRU+864");
		expect(getAlgorithmLifecycle("aimer192s")?.name).toBe("AIMer192s");
	});

	it("does not change the status of any existing NIST entry", () => {
		expect(getAlgorithmLifecycle("kyber-768")?.status).toBe("NIST_FINAL");
		expect(getAlgorithmLifecycle("dilithium-3")?.status).toBe("NIST_FINAL");
	});
});
