/**
 * Official NIST SP 800-232 known-answer tests for the Ascon implementation.
 *
 * Every vector in ./vectors (sourced from ascon/ascon-c at the pinned commit in
 * vectors/README.md) must pass. These tests are the proof behind the "Ascon" /
 * "SP 800-232" labels: if a vector fails, the label is not earned.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
	asconAead128Decrypt,
	asconAead128Encrypt,
	asconCxof128,
	asconHash256,
	asconXof128,
} from "./index.js";

const VECTORS_DIR = join(dirname(fileURLToPath(import.meta.url)), "vectors");

function hexToBytes(hex: string): Uint8Array {
	const clean = hex.trim();
	if (clean.length === 0) return new Uint8Array(0);
	const out = new Uint8Array(clean.length / 2);
	for (let i = 0; i < out.length; i++) {
		out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
	}
	return out;
}

function bytesToHex(bytes: Uint8Array): string {
	let hex = "";
	for (const byte of bytes) {
		hex += byte.toString(16).padStart(2, "0");
	}
	return hex.toUpperCase();
}

interface KatRecord {
	Count?: string;
	Key?: string;
	Nonce?: string;
	PT?: string;
	AD?: string;
	CT?: string;
	Msg?: string;
	MD?: string;
	Z?: string;
}

/** Parse a KAT file into records keyed by the field names on each line. */
function parseKat(fileName: string): KatRecord[] {
	const text = readFileSync(join(VECTORS_DIR, fileName), "utf8");
	const records: KatRecord[] = [];
	let current: KatRecord = {};
	for (const rawLine of text.split("\n")) {
		const line = rawLine.trim();
		if (line.length === 0) {
			if (Object.keys(current).length > 0) {
				records.push(current);
				current = {};
			}
			continue;
		}
		const eq = line.indexOf("=");
		if (eq === -1) continue;
		const key = line.slice(0, eq).trim() as keyof KatRecord;
		current[key] = line.slice(eq + 1).trim();
	}
	if (Object.keys(current).length > 0) records.push(current);
	return records;
}

describe("Ascon-AEAD128 KAT (SP 800-232)", () => {
	const vectors = parseKat("LWC_AEAD_KAT_128_128.txt");

	it("loads a non-trivial number of vectors", () => {
		expect(vectors.length).toBeGreaterThan(1000);
	});

	it("encrypts every vector to the expected ciphertext and tag", () => {
		for (const v of vectors) {
			const key = hexToBytes(v.Key ?? "");
			const nonce = hexToBytes(v.Nonce ?? "");
			const pt = hexToBytes(v.PT ?? "");
			const ad = hexToBytes(v.AD ?? "");
			const ct = asconAead128Encrypt(key, nonce, pt, ad);
			expect(bytesToHex(ct), `Count ${v.Count}`).toBe(v.CT);
		}
	});

	it("decrypts every vector back to the plaintext", () => {
		for (const v of vectors) {
			const key = hexToBytes(v.Key ?? "");
			const nonce = hexToBytes(v.Nonce ?? "");
			const ad = hexToBytes(v.AD ?? "");
			const ctWithTag = hexToBytes(v.CT ?? "");
			const message = asconAead128Decrypt(key, nonce, ctWithTag, ad);
			expect(message, `Count ${v.Count}`).not.toBeNull();
			expect(bytesToHex(message as Uint8Array), `Count ${v.Count}`).toBe(v.PT ?? "");
		}
	});

	it("fails closed on a tampered tag and a tampered ciphertext", () => {
		const v = vectors.find((r) => (r.PT ?? "").length > 0 && (r.CT ?? "").length > 0);
		expect(v).toBeDefined();
		const record = v as KatRecord;
		const key = hexToBytes(record.Key ?? "");
		const nonce = hexToBytes(record.Nonce ?? "");
		const ad = hexToBytes(record.AD ?? "");
		const ctWithTag = hexToBytes(record.CT ?? "");

		const tamperedTag = Uint8Array.from(ctWithTag);
		const lastIndex = tamperedTag.length - 1;
		tamperedTag[lastIndex] = (tamperedTag[lastIndex] ?? 0) ^ 0x01;
		expect(asconAead128Decrypt(key, nonce, tamperedTag, ad)).toBeNull();

		const tamperedCt = Uint8Array.from(ctWithTag);
		tamperedCt[0] = (tamperedCt[0] ?? 0) ^ 0x01;
		expect(asconAead128Decrypt(key, nonce, tamperedCt, ad)).toBeNull();

		// A ciphertext shorter than the tag cannot verify.
		expect(asconAead128Decrypt(key, nonce, new Uint8Array(4), ad)).toBeNull();
	});

	it("rejects a wrong-length key or nonce", () => {
		expect(() =>
			asconAead128Encrypt(new Uint8Array(15), new Uint8Array(16), new Uint8Array(0)),
		).toThrow(/key must be 16 bytes/);
		expect(() =>
			asconAead128Encrypt(new Uint8Array(16), new Uint8Array(15), new Uint8Array(0)),
		).toThrow(/nonce must be 16 bytes/);
		expect(() =>
			asconAead128Decrypt(new Uint8Array(15), new Uint8Array(16), new Uint8Array(16)),
		).toThrow(/key must be 16 bytes/);
	});
});

describe("Ascon-Hash256 KAT (SP 800-232)", () => {
	const vectors = parseKat("LWC_HASH_KAT_128_256.txt");

	it("hashes every vector to the expected 32-byte digest", () => {
		expect(vectors.length).toBeGreaterThan(0);
		for (const v of vectors) {
			const message = hexToBytes(v.Msg ?? "");
			const digest = asconHash256(message);
			expect(digest.length).toBe(32);
			expect(bytesToHex(digest), `Count ${v.Count}`).toBe(v.MD);
		}
	});
});

describe("Ascon-XOF128 KAT (SP 800-232)", () => {
	const vectors = parseKat("LWC_XOF_KAT_128_512.txt");

	it("produces the expected extendable output for every vector", () => {
		expect(vectors.length).toBeGreaterThan(0);
		for (const v of vectors) {
			const message = hexToBytes(v.Msg ?? "");
			const expected = v.MD ?? "";
			const out = asconXof128(message, expected.length / 2);
			expect(bytesToHex(out), `Count ${v.Count}`).toBe(expected);
		}
	});

	it("streams a prefix consistent with a longer request", () => {
		const message = hexToBytes("00112233");
		const long = asconXof128(message, 64);
		const short = asconXof128(message, 16);
		expect(bytesToHex(long).slice(0, 32)).toBe(bytesToHex(short));
	});

	it("returns an empty output for zero length", () => {
		expect(asconXof128(new Uint8Array(0), 0)).toEqual(new Uint8Array(0));
	});

	it("rejects a negative output length", () => {
		expect(() => asconXof128(new Uint8Array(0), -1)).toThrow(/non-negative/);
	});
});

describe("Ascon-CXOF128 KAT (SP 800-232)", () => {
	const vectors = parseKat("LWC_CXOF_KAT_128_512.txt");

	it("produces the expected customized output for every vector", () => {
		expect(vectors.length).toBeGreaterThan(0);
		for (const v of vectors) {
			const message = hexToBytes(v.Msg ?? "");
			const customization = hexToBytes(v.Z ?? "");
			const expected = v.MD ?? "";
			const out = asconCxof128(message, customization, expected.length / 2);
			expect(bytesToHex(out), `Count ${v.Count}`).toBe(expected);
		}
	});

	it("separates domains by customization string", () => {
		const message = hexToBytes("a1b2c3");
		const a = asconCxof128(message, hexToBytes("01"), 32);
		const b = asconCxof128(message, hexToBytes("02"), 32);
		expect(bytesToHex(a)).not.toBe(bytesToHex(b));
	});

	it("rejects a negative output length", () => {
		expect(() => asconCxof128(new Uint8Array(0), new Uint8Array(0), -1)).toThrow(/non-negative/);
	});
});
