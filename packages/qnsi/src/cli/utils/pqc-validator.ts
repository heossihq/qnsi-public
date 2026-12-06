export const APPROVED_PQC_ALGORITHMS = {
	signature: [
		"dilithium-2",
		"dilithium-3",
		"dilithium-5",
		"falcon-512",
		"falcon-1024",
		"sphincs-sha2-128f",
	],
	kem: ["kyber-512", "kyber-768", "kyber-1024"],
} as const;

/**
 * NIST security category of each approved parameter set (FIPS 203, 204, 205; Falcon per the
 * Round 3 submission). Category, not marketing level: ML-DSA-44 ("dilithium-2") is category 2.
 * FIPS 204 defines no category-1 ML-DSA set, so the category-1 signature is SLH-DSA-SHA2-128f.
 */
export const PQC_ALGORITHM_NIST_CATEGORY = {
	"dilithium-2": 2,
	"dilithium-3": 3,
	"dilithium-5": 5,
	"falcon-512": 1,
	"falcon-1024": 5,
	"sphincs-sha2-128f": 1,
	"kyber-512": 1,
	"kyber-768": 3,
	"kyber-1024": 5,
} as const satisfies Record<
	(typeof APPROVED_PQC_ALGORITHMS)["signature" | "kem"][number],
	1 | 2 | 3 | 4 | 5
>;

export type ApprovedSignatureAlgorithm = (typeof APPROVED_PQC_ALGORITHMS.signature)[number];
export type ApprovedKemAlgorithm = (typeof APPROVED_PQC_ALGORITHMS.kem)[number];

export function validatePqcAlgorithm(
	algorithm: string,
	type: "signature" | "kem",
): algorithm is ApprovedSignatureAlgorithm | ApprovedKemAlgorithm {
	const approved = APPROVED_PQC_ALGORITHMS[type];
	return approved.includes(algorithm as never);
}

export function getRecommendedPqcAlgorithm(
	securityLevel: 1 | 3 | 5,
	type: "signature" | "kem",
): string {
	if (type === "signature") {
		switch (securityLevel) {
			case 1:
				// No ML-DSA set is category 1; SLH-DSA-SHA2-128f is the NIST-final category-1 signature.
				return "sphincs-sha2-128f";
			case 3:
				return "dilithium-3";
			case 5:
				return "dilithium-5";
		}
	} else {
		switch (securityLevel) {
			case 1:
				return "kyber-512";
			case 3:
				return "kyber-768";
			case 5:
				return "kyber-1024";
		}
	}
}

export interface PqcSecurityProfile {
	readonly signatureAlgorithm: ApprovedSignatureAlgorithm;
	readonly kemAlgorithm: ApprovedKemAlgorithm;
	readonly securityLevel: 1 | 3 | 5;
	readonly hybridMode: boolean;
}

export function getDefaultSecurityProfile(): PqcSecurityProfile {
	return {
		// Both algorithms meet the declared level: ML-DSA-65 and ML-KEM-768 are category 3.
		signatureAlgorithm: "dilithium-3",
		kemAlgorithm: "kyber-768",
		securityLevel: 3,
		hybridMode: true,
	};
}

export function validateSecurityProfile(profile: Partial<PqcSecurityProfile>): string[] {
	const errors: string[] = [];

	if (
		profile.signatureAlgorithm &&
		!validatePqcAlgorithm(profile.signatureAlgorithm, "signature")
	) {
		errors.push(
			`Invalid signature algorithm: ${profile.signatureAlgorithm}. ` +
				`Approved: ${APPROVED_PQC_ALGORITHMS.signature.join(", ")}`,
		);
	}

	if (profile.kemAlgorithm && !validatePqcAlgorithm(profile.kemAlgorithm, "kem")) {
		errors.push(
			`Invalid KEM algorithm: ${profile.kemAlgorithm}. ` +
				`Approved: ${APPROVED_PQC_ALGORITHMS.kem.join(", ")}`,
		);
	}

	if (profile.securityLevel && ![1, 3, 5].includes(profile.securityLevel)) {
		errors.push(`Invalid security level: ${profile.securityLevel}. Must be 1, 3, or 5.`);
	}

	// A profile may not claim a level its algorithms do not reach.
	if (profile.securityLevel && [1, 3, 5].includes(profile.securityLevel)) {
		for (const algorithm of [profile.signatureAlgorithm, profile.kemAlgorithm]) {
			if (!algorithm || !(algorithm in PQC_ALGORITHM_NIST_CATEGORY)) continue;
			const category = PQC_ALGORITHM_NIST_CATEGORY[algorithm];
			if (category < profile.securityLevel) {
				errors.push(
					`${algorithm} is NIST category ${category}, below the declared security level ${profile.securityLevel}.`,
				);
			}
		}
	}

	return errors;
}
