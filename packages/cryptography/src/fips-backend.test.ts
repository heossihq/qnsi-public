import { describe, expect, it } from "vitest";
import {
	assertNoSoftwareFallbackForFips,
	FIPS_VALIDATED_BACKEND,
	FIPS_VALIDATED_BACKEND_ID,
	FIPS_VALIDATED_FORBIDDEN_FALLBACKS,
	isFipsValidatedBackend,
} from "./fips-backend.js";

describe("fips-validated backend descriptor (item 10)", () => {
	it("reserves the 'fips-validated' backend id with inherited-validation and fail-closed flags", () => {
		expect(FIPS_VALIDATED_BACKEND_ID).toBe("fips-validated");
		expect(FIPS_VALIDATED_BACKEND).toEqual({
			backendId: "fips-validated",
			inheritedValidation: true,
			failClosed: true,
			forbiddenFallbacks: ["liboqs", "noble"],
		});
	});

	it("names liboqs and noble as forbidden fallbacks", () => {
		expect([...FIPS_VALIDATED_FORBIDDEN_FALLBACKS]).toEqual(["liboqs", "noble"]);
	});

	it("recognises the fips-validated backend id and rejects others", () => {
		expect(isFipsValidatedBackend("fips-validated")).toBe(true);
		expect(isFipsValidatedBackend("liboqs")).toBe(false);
		expect(isFipsValidatedBackend(null)).toBe(false);
		expect(isFipsValidatedBackend(undefined)).toBe(false);
	});

	it("does nothing when the backend is not fips-validated", () => {
		expect(() => assertNoSoftwareFallbackForFips("liboqs", "noble")).not.toThrow();
	});

	it("allows a non-software provider for a fips-validated key (e.g. an HSM module id)", () => {
		expect(() => assertNoSoftwareFallbackForFips("fips-validated", "aws-lc-fips")).not.toThrow();
	});

	it("FAILS CLOSED when a fips-validated key would be routed to liboqs", () => {
		expect(() => assertNoSoftwareFallbackForFips("fips-validated", "liboqs")).toThrow(
			/never fall back/,
		);
	});

	it("FAILS CLOSED when a fips-validated key would be routed to noble", () => {
		expect(() => assertNoSoftwareFallbackForFips("fips-validated", "noble")).toThrow(
			/never fall back/,
		);
	});
});
