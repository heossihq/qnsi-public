import { describe, expect, it } from "vitest";

import {
	ASCON_ALGORITHM_TAG,
	ASCON_ENABLED_BY_DEFAULT,
	ASCON_LIGHTWEIGHT_ALGORITHMS,
	getPqcAlgorithmKind,
	isAsconLightweightAlgorithm,
	isCoreKemAlgorithm,
	isCoreSignatureAlgorithm,
	isPqcKemAlgorithm,
	isPqcSignatureAlgorithm,
	isPreStandardPqcAlgorithm,
	listPqcAlgorithmsByKind,
	PQC_CORE_KEM_ALGORITHMS,
	PQC_CORE_SIGNATURE_ALGORITHMS,
	PQC_KEM_ALGORITHMS,
	PQC_SIGNATURE_ALGORITHMS,
} from "./algorithm-registry.js";

describe("PQC algorithm membership predicates", () => {
	it("recognises KEM algorithms and rejects non-members", () => {
		expect(isPqcKemAlgorithm("kyber-768")).toBe(true);
		expect(isPqcKemAlgorithm("hqc-128")).toBe(true);
		expect(isPqcKemAlgorithm("dilithium-3")).toBe(false);
		expect(isPqcKemAlgorithm("made-up")).toBe(false);
	});

	it("recognises signature algorithms and rejects non-members", () => {
		expect(isPqcSignatureAlgorithm("dilithium-3")).toBe(true);
		expect(isPqcSignatureAlgorithm("falcon-1024")).toBe(true);
		expect(isPqcSignatureAlgorithm("kyber-768")).toBe(false);
		expect(isPqcSignatureAlgorithm("made-up")).toBe(false);
	});

	it("identifies the core NIST-finalized KEM set", () => {
		expect(isCoreKemAlgorithm("kyber-512")).toBe(true);
		expect(isCoreKemAlgorithm("kyber-768")).toBe(true);
		expect(isCoreKemAlgorithm("kyber-1024")).toBe(true);
		expect(isCoreKemAlgorithm("hqc-128")).toBe(false);
	});

	it("identifies the core NIST-finalized signature set and excludes pre-standard Falcon", () => {
		expect(isCoreSignatureAlgorithm("dilithium-3")).toBe(true);
		expect(isCoreSignatureAlgorithm("sphincs-shake-128f-simple")).toBe(true);
		// FN-DSA / Falcon is FIPS 206, not yet published, so it must not be in the finalized core set.
		expect(isCoreSignatureAlgorithm("falcon-512")).toBe(false);
		expect(isCoreSignatureAlgorithm("falcon-1024")).toBe(false);
	});

	it("keeps Falcon out of the core signature constant but present in the full catalogue", () => {
		expect(PQC_CORE_SIGNATURE_ALGORITHMS as readonly string[]).not.toContain("falcon-512");
		expect(PQC_CORE_SIGNATURE_ALGORITHMS as readonly string[]).not.toContain("falcon-1024");
		expect(PQC_SIGNATURE_ALGORITHMS as readonly string[]).toContain("falcon-512");
		expect(PQC_SIGNATURE_ALGORITHMS as readonly string[]).toContain("falcon-1024");
	});

	it("keeps HQC out of the core finalized KEM constant; it stays only in the classification list", () => {
		expect(PQC_CORE_KEM_ALGORITHMS as readonly string[]).not.toContain("hqc-128");
		expect(PQC_KEM_ALGORITHMS as readonly string[]).toContain("hqc-128");
	});
});

describe("getPqcAlgorithmKind", () => {
	it("classifies a KEM as kem and a signature as signature", () => {
		expect(getPqcAlgorithmKind("kyber-768")).toBe("kem");
		expect(getPqcAlgorithmKind("dilithium-3")).toBe("signature");
	});
});

describe("listPqcAlgorithmsByKind", () => {
	it("returns the KEM catalogue for kem and the signature catalogue for signature", () => {
		expect(listPqcAlgorithmsByKind("kem")).toBe(PQC_KEM_ALGORITHMS);
		expect(listPqcAlgorithmsByKind("signature")).toBe(PQC_SIGNATURE_ALGORITHMS);
	});
});

describe("isPreStandardPqcAlgorithm", () => {
	it("marks Falcon / FN-DSA as pre-standard (FIPS 206, not yet published)", () => {
		expect(isPreStandardPqcAlgorithm("falcon-512")).toBe(true);
		expect(isPreStandardPqcAlgorithm("falcon-1024")).toBe(true);
	});

	it("marks every HQC parameter set as pre-standard (draft standard pending)", () => {
		expect(isPreStandardPqcAlgorithm("hqc-128")).toBe(true);
		expect(isPreStandardPqcAlgorithm("hqc-192")).toBe(true);
		expect(isPreStandardPqcAlgorithm("hqc-256")).toBe(true);
	});

	it("does not mark NIST-finalized algorithms as pre-standard", () => {
		expect(isPreStandardPqcAlgorithm("kyber-768")).toBe(false);
		expect(isPreStandardPqcAlgorithm("dilithium-3")).toBe(false);
		expect(isPreStandardPqcAlgorithm("sphincs-shake-128f-simple")).toBe(false);
	});

	it("treats finalized-but-deprecated classical algorithms as standardized, not pre-standard", () => {
		expect(isPreStandardPqcAlgorithm("rsa-2048")).toBe(false);
		expect(isPreStandardPqcAlgorithm("ecdsa-p256")).toBe(false);
	});

	it("fails closed for unknown identifiers by treating them as pre-standard", () => {
		expect(isPreStandardPqcAlgorithm("made-up-algorithm")).toBe(true);
	});
});

describe("Ascon lightweight family (SP 800-232)", () => {
	it("lists exactly the four SP 800-232 functions", () => {
		expect([...ASCON_LIGHTWEIGHT_ALGORITHMS]).toEqual([
			"ascon-aead128",
			"ascon-hash256",
			"ascon-xof128",
			"ascon-cxof128",
		]);
	});

	it("is tagged lightweight and off by default", () => {
		expect(ASCON_ALGORITHM_TAG).toBe("lightweight");
		expect(ASCON_ENABLED_BY_DEFAULT).toBe(false);
	});

	it("recognises Ascon members and rejects non-members", () => {
		expect(isAsconLightweightAlgorithm("ascon-aead128")).toBe(true);
		expect(isAsconLightweightAlgorithm("ascon-cxof128")).toBe(true);
		expect(isAsconLightweightAlgorithm("kyber-768")).toBe(false);
		expect(isAsconLightweightAlgorithm("aes-256-gcm")).toBe(false);
	});

	it("keeps Ascon out of the PQC KEM and signature catalogues and their predicates", () => {
		for (const algorithm of ASCON_LIGHTWEIGHT_ALGORITHMS) {
			expect(isPqcKemAlgorithm(algorithm)).toBe(false);
			expect(isPqcSignatureAlgorithm(algorithm)).toBe(false);
			expect(PQC_KEM_ALGORITHMS as readonly string[]).not.toContain(algorithm);
			expect(PQC_SIGNATURE_ALGORITHMS as readonly string[]).not.toContain(algorithm);
		}
	});
});
