import { describe, expect, it } from "vitest";
import {
	ALGORITHM_NIST_NAMES,
	formatPqcAlgorithmForTelemetry,
	getPqcFipsFamily,
	getPqcFipsLabel,
	toNistAlgorithmName,
} from "./pqc-standards.js";
import type { PqcAlgorithm } from "./provider.js";

const UNKNOWN = "not-a-real-algorithm" as PqcAlgorithm;

describe("pqc-standards lookups", () => {
	it("maps catalogued algorithms to a FIPS family and label", () => {
		expect(getPqcFipsFamily("kyber-768")).toBe("ML-KEM");
		expect(getPqcFipsLabel("kyber-768")).toBe(ALGORITHM_NIST_NAMES["kyber-768"]);
		expect(getPqcFipsLabel("kyber-768")).toBeTruthy();
	});

	it("returns null family and label for unknown algorithms", () => {
		expect(getPqcFipsFamily(UNKNOWN)).toBeNull();
		expect(getPqcFipsLabel(UNKNOWN)).toBeNull();
	});

	it("formats telemetry with the label when known and the raw name otherwise", () => {
		expect(formatPqcAlgorithmForTelemetry("kyber-768")).toBe(getPqcFipsLabel("kyber-768"));
		expect(formatPqcAlgorithmForTelemetry(UNKNOWN)).toBe(UNKNOWN);
	});

	it("converts to NIST names with passthrough for unknown identifiers", () => {
		expect(toNistAlgorithmName("kyber-768")).toBe(ALGORITHM_NIST_NAMES["kyber-768"]);
		expect(toNistAlgorithmName("rsa-2048")).toBe("rsa-2048");
	});
});
