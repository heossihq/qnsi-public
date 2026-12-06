/**
 * Ascon-AEAD128 (NIST SP 800-232) authenticated encryption with associated data.
 *
 * SP 800-232: https://csrc.nist.gov/pubs/sp/800/232/final (verified 2026-11-05).
 * Algorithm transcribed from the Ascon reference (ascon/ascon-c, commit
 * 446347f21b209f3921c65ece70027c366cbe1693). Proven by the official NIST KAT in
 * ./vectors/LWC_AEAD_KAT_128_128.txt (every KAT must pass before the label ships).
 *
 * Fail closed: decryption returns null on any tag mismatch and never emits
 * plaintext in that case. The nonce is caller-supplied and 16 bytes; a 128-bit
 * nonce MUST NEVER be reused with the same key (see docs and the throwing guard).
 */
import {
	type AsconState,
	clearBytes,
	createState,
	DSEP,
	loadBytes,
	pad,
	permute,
	storeBytes,
} from "./permutation.js";

export const ASCON_AEAD128_KEY_BYTES = 16;
export const ASCON_AEAD128_NONCE_BYTES = 16;
export const ASCON_AEAD128_TAG_BYTES = 16;

const RATE = 16; // Ascon-AEAD128 processes 16-byte blocks.
const PA = 12;
const PB = 8;

/**
 * ASCON_128A_IV per SP 800-232 field layout:
 * variant(1)<<0 | pa(12)<<16 | pb(8)<<20 | tagBits(128)<<24 | rateBytes(16)<<40.
 */
const AEAD_IV = (1n << 0n) | (12n << 16n) | (8n << 20n) | (128n << 24n) | (16n << 40n);

function initState(key: Uint8Array, nonce: Uint8Array): { s: AsconState; k0: bigint; k1: bigint } {
	const k0 = loadBytes(key, 0, 8);
	const k1 = loadBytes(key, 8, 8);
	const n0 = loadBytes(nonce, 0, 8);
	const n1 = loadBytes(nonce, 8, 8);
	const s = createState();
	s[0] = AEAD_IV;
	s[1] = k0;
	s[2] = k1;
	s[3] = n0;
	s[4] = n1;
	permute(s, PA);
	s[3] ^= k0;
	s[4] ^= k1;
	return { s, k0, k1 };
}

function absorbAssociatedData(s: AsconState, ad: Uint8Array): void {
	if (ad.length === 0) return;
	let offset = 0;
	let remaining = ad.length;
	while (remaining >= RATE) {
		s[0] ^= loadBytes(ad, offset, 8);
		s[1] ^= loadBytes(ad, offset + 8, 8);
		permute(s, PB);
		offset += RATE;
		remaining -= RATE;
	}
	if (remaining >= 8) {
		s[0] ^= loadBytes(ad, offset, 8);
		s[1] ^= loadBytes(ad, offset + 8, remaining - 8);
		s[1] ^= pad(remaining - 8);
	} else {
		s[0] ^= loadBytes(ad, offset, remaining);
		s[0] ^= pad(remaining);
	}
	permute(s, PB);
}

function finalize(s: AsconState, k0: bigint, k1: bigint, tag: Uint8Array): void {
	s[2] ^= k0;
	s[3] ^= k1;
	permute(s, PA);
	s[3] ^= k0;
	s[4] ^= k1;
	storeBytes(tag, 0, s[3], 8);
	storeBytes(tag, 8, s[4], 8);
}

function validateInputs(key: Uint8Array, nonce: Uint8Array): void {
	if (key.length !== ASCON_AEAD128_KEY_BYTES) {
		throw new Error(`Ascon-AEAD128 key must be ${ASCON_AEAD128_KEY_BYTES} bytes`);
	}
	if (nonce.length !== ASCON_AEAD128_NONCE_BYTES) {
		throw new Error(
			`Ascon-AEAD128 nonce must be ${ASCON_AEAD128_NONCE_BYTES} bytes and MUST NEVER be reused with the same key`,
		);
	}
}

/** Encrypt, returning ciphertext with the 16-byte tag appended. */
export function asconAead128Encrypt(
	key: Uint8Array,
	nonce: Uint8Array,
	plaintext: Uint8Array,
	associatedData: Uint8Array = new Uint8Array(0),
): Uint8Array {
	validateInputs(key, nonce);
	const { s, k0, k1 } = initState(key, nonce);
	absorbAssociatedData(s, associatedData);
	// Domain separation between associated data and plaintext.
	s[4] ^= DSEP;

	const out = new Uint8Array(plaintext.length + ASCON_AEAD128_TAG_BYTES);
	let offset = 0;
	let remaining = plaintext.length;
	while (remaining >= RATE) {
		s[0] ^= loadBytes(plaintext, offset, 8);
		s[1] ^= loadBytes(plaintext, offset + 8, 8);
		storeBytes(out, offset, s[0], 8);
		storeBytes(out, offset + 8, s[1], 8);
		permute(s, PB);
		offset += RATE;
		remaining -= RATE;
	}
	if (remaining >= 8) {
		s[0] ^= loadBytes(plaintext, offset, 8);
		s[1] ^= loadBytes(plaintext, offset + 8, remaining - 8);
		storeBytes(out, offset, s[0], 8);
		storeBytes(out, offset + 8, s[1], remaining - 8);
		s[1] ^= pad(remaining - 8);
	} else {
		s[0] ^= loadBytes(plaintext, offset, remaining);
		storeBytes(out, offset, s[0], remaining);
		s[0] ^= pad(remaining);
	}

	const tag = new Uint8Array(ASCON_AEAD128_TAG_BYTES);
	finalize(s, k0, k1, tag);
	out.set(tag, plaintext.length);
	return out;
}

/**
 * Decrypt and verify. Returns the plaintext, or null if the tag does not verify.
 * On failure no plaintext is returned (fail closed).
 */
export function asconAead128Decrypt(
	key: Uint8Array,
	nonce: Uint8Array,
	ciphertextWithTag: Uint8Array,
	associatedData: Uint8Array = new Uint8Array(0),
): Uint8Array | null {
	validateInputs(key, nonce);
	if (ciphertextWithTag.length < ASCON_AEAD128_TAG_BYTES) return null;
	const ctLen = ciphertextWithTag.length - ASCON_AEAD128_TAG_BYTES;
	const ciphertext = ciphertextWithTag.subarray(0, ctLen);
	const receivedTag = ciphertextWithTag.subarray(ctLen);

	const { s, k0, k1 } = initState(key, nonce);
	absorbAssociatedData(s, associatedData);
	s[4] ^= DSEP;

	const message = new Uint8Array(ctLen);
	let offset = 0;
	let remaining = ctLen;
	while (remaining >= RATE) {
		const c0 = loadBytes(ciphertext, offset, 8);
		const c1 = loadBytes(ciphertext, offset + 8, 8);
		storeBytes(message, offset, s[0] ^ c0, 8);
		storeBytes(message, offset + 8, s[1] ^ c1, 8);
		s[0] = c0;
		s[1] = c1;
		permute(s, PB);
		offset += RATE;
		remaining -= RATE;
	}
	if (remaining >= 8) {
		const c0 = loadBytes(ciphertext, offset, 8);
		const c1 = loadBytes(ciphertext, offset + 8, remaining - 8);
		storeBytes(message, offset, s[0] ^ c0, 8);
		storeBytes(message, offset + 8, s[1] ^ c1, remaining - 8);
		s[0] = c0;
		s[1] = clearBytes(s[1], remaining - 8) | c1;
		s[1] ^= pad(remaining - 8);
	} else {
		const c0 = loadBytes(ciphertext, offset, remaining);
		storeBytes(message, offset, s[0] ^ c0, remaining);
		s[0] = clearBytes(s[0], remaining) | c0;
		s[0] ^= pad(remaining);
	}

	const tag = new Uint8Array(ASCON_AEAD128_TAG_BYTES);
	finalize(s, k0, k1, tag);
	if (!constantTimeEquals(tag, receivedTag)) return null;
	return message;
}

/**
 * Constant-time comparison of two 16-byte tags. Both arguments are always the
 * fixed tag length here (the computed tag and the received tag, the latter sliced
 * to exactly ASCON_AEAD128_TAG_BYTES by the length guard at the top of decrypt),
 * so no length branch is needed.
 */
function constantTimeEquals(a: Uint8Array, b: Uint8Array): boolean {
	let diff = 0;
	for (let i = 0; i < a.length; i++) {
		diff |= (a[i] as number) ^ (b[i] as number);
	}
	return diff === 0;
}
