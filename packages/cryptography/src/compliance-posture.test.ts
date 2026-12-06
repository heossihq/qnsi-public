import { describe, expect, it } from "vitest";

import { ASCON_SP_800_232_POSTURE, getCompliancePostureTelemetry } from "./compliance-posture.js";

describe("ASCON_SP_800_232_POSTURE", () => {
	it("records the SP 800-232 standard claim without a CMVP validation claim", () => {
		expect(ASCON_SP_800_232_POSTURE.standard).toBe("NIST SP 800-232");
		expect(ASCON_SP_800_232_POSTURE.katVerified).toBe(true);
		expect(ASCON_SP_800_232_POSTURE.cmvpValidated).toBe(false);
		expect(ASCON_SP_800_232_POSTURE.enabledByDefault).toBe(false);
		expect(ASCON_SP_800_232_POSTURE.family).toBe("lightweight");
	});

	it("names exactly the four SP 800-232 functions", () => {
		expect([...ASCON_SP_800_232_POSTURE.functions]).toEqual([
			"Ascon-AEAD128",
			"Ascon-Hash256",
			"Ascon-XOF128",
			"Ascon-CXOF128",
		]);
	});
});

describe("getCompliancePostureTelemetry", () => {
	it("returns a minimal posture with fips validation false by default", () => {
		const posture = getCompliancePostureTelemetry();
		expect(posture.pqc_fips_validated).toBe(false);
		expect(posture.pqc_standard_family).toBeUndefined();
		expect(posture.pqc_algorithm).toBeUndefined();
		expect(posture.classical_fips_mode).toBeUndefined();
	});

	it("maps a PQC algorithm to its standard family and telemetry label", () => {
		const posture = getCompliancePostureTelemetry({ pqcAlgorithm: "dilithium-3" });
		expect(posture.pqc_standard_family).toBeDefined();
		expect(posture.pqc_algorithm).toBeTruthy();
	});

	it("passes through every optional provider and openssl field when supplied", () => {
		const posture = getCompliancePostureTelemetry({
			pqcAlgorithm: "kyber-768",
			pqcFipsValidated: true,
			classicalFipsMode: true,
			opensslVersion: "3.5.0",
			opensslFipsProviderPath: "/opt/fips.so",
			pqcProviderName: "liboqs",
			pqcProviderVersion: "0.16.0",
			pqcProviderModulePath: "/opt/liboqs.so",
		});
		expect(posture.pqc_fips_validated).toBe(true);
		expect(posture.classical_fips_mode).toBe(true);
		expect(posture.openssl_version).toBe("3.5.0");
		expect(posture.openssl_fips_provider_path).toBe("/opt/fips.so");
		expect(posture.pqc_provider).toBe("liboqs");
		expect(posture.pqc_provider_version).toBe("0.16.0");
		expect(posture.pqc_provider_module_path).toBe("/opt/liboqs.so");
	});

	it("omits classical_fips_mode when it is explicitly false only if not boolean", () => {
		const posture = getCompliancePostureTelemetry({ classicalFipsMode: false });
		expect(posture.classical_fips_mode).toBe(false);
	});
});
