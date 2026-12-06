import {
	formatPqcAlgorithmForTelemetry,
	getPqcFipsFamily,
	type PqcFipsFamily,
} from "./pqc-standards.js";
import type { PqcAlgorithm } from "./provider.js";

export interface CompliancePostureInput {
	readonly pqcAlgorithm?: PqcAlgorithm;
	readonly classicalFipsMode?: boolean;
	readonly pqcFipsValidated?: boolean;
	readonly opensslVersion?: string;
	readonly opensslFipsProviderPath?: string;
	readonly pqcProviderName?: string;
	readonly pqcProviderVersion?: string;
	readonly pqcProviderModulePath?: string;
}

export interface CompliancePostureTelemetry {
	readonly pqc_standard_family?: PqcFipsFamily | null;
	readonly pqc_algorithm?: string;
	readonly pqc_fips_validated: boolean;
	readonly classical_fips_mode?: boolean;
	readonly openssl_version?: string;
	readonly openssl_fips_provider_path?: string;
	readonly pqc_provider?: string;
	readonly pqc_provider_version?: string;
	readonly pqc_provider_module_path?: string;
}

/**
 * Compliance posture for the Ascon lightweight family (NIST SP 800-232).
 *
 * Ascon-AEAD128 / Ascon-Hash256 / Ascon-XOF128 / Ascon-CXOF128 are standardized by
 * NIST in SP 800-232 (final, 2025-08-13) and verified in this repository against
 * the official NIST known-answer tests. They are NOT a CAVP/CMVP-validated module:
 * the label "SP 800-232" is a standards claim earned by the KATs, not a validation
 * claim. The family is a lightweight symmetric option for constrained (IoT / OT)
 * use, OFF by default in policy tiers and opt-in.
 * Source: https://csrc.nist.gov/pubs/sp/800/232/final (verified 2026-11-05).
 */
export const ASCON_SP_800_232_POSTURE = {
	standard: "NIST SP 800-232",
	standardFinalizedOn: "2025-08-13",
	functions: ["Ascon-AEAD128", "Ascon-Hash256", "Ascon-XOF128", "Ascon-CXOF128"],
	family: "lightweight",
	katVerified: true,
	cmvpValidated: false,
	enabledByDefault: false,
	sourceUrl: "https://csrc.nist.gov/pubs/sp/800/232/final",
} as const;

export function getCompliancePostureTelemetry(
	input: CompliancePostureInput = {},
): CompliancePostureTelemetry {
	const pqcFipsValidated = input.pqcFipsValidated ?? false;

	return {
		...(input.pqcAlgorithm
			? {
					pqc_standard_family: getPqcFipsFamily(input.pqcAlgorithm),
					pqc_algorithm: formatPqcAlgorithmForTelemetry(input.pqcAlgorithm),
				}
			: {}),
		pqc_fips_validated: pqcFipsValidated,
		...(typeof input.classicalFipsMode === "boolean"
			? { classical_fips_mode: input.classicalFipsMode }
			: {}),
		...(input.opensslVersion ? { openssl_version: input.opensslVersion } : {}),
		...(input.opensslFipsProviderPath
			? { openssl_fips_provider_path: input.opensslFipsProviderPath }
			: {}),
		...(input.pqcProviderName ? { pqc_provider: input.pqcProviderName } : {}),
		...(input.pqcProviderVersion ? { pqc_provider_version: input.pqcProviderVersion } : {}),
		...(input.pqcProviderModulePath
			? { pqc_provider_module_path: input.pqcProviderModulePath }
			: {}),
	};
}
