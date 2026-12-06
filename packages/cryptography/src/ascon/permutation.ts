/**
 * Ascon permutation and 64-bit word primitives for NIST SP 800-232.
 *
 * NIST SP 800-232, Ascon-Based Lightweight Cryptography Standards for Constrained
 * Devices (final, published 2025-08-13):
 * https://csrc.nist.gov/pubs/sp/800/232/final (verified 2026-11-05).
 *
 * The state is five 64-bit words. SP 800-232 loads bytes into a word
 * least-significant-byte first (byte index i occupies bit position 8*i), matching
 * the Ascon reference LOADBYTES / STOREBYTES. The round function, round-constant
 * schedule, and rotation offsets are taken from the Ascon reference implementation
 * (ascon/ascon-c, commit 446347f21b209f3921c65ece70027c366cbe1693), which the
 * maintainers state tracks NIST SP 800-232. Correctness is proven by the official
 * NIST known-answer tests in ./vectors; every labelled function must pass them.
 */

const MASK64 = (1n << 64n) - 1n;

/** Round-constant schedule for the 12-round permutation p12 (reference order). */
const ROUND_CONSTANTS_P12: readonly bigint[] = [
	0xf0n,
	0xe1n,
	0xd2n,
	0xc3n,
	0xb4n,
	0xa5n,
	0x96n,
	0x87n,
	0x78n,
	0x69n,
	0x5an,
	0x4bn,
];

/** The Ascon state: exactly five 64-bit words. */
export type AsconState = [bigint, bigint, bigint, bigint, bigint];

export function createState(): AsconState {
	return [0n, 0n, 0n, 0n, 0n];
}

/** Right-rotate a 64-bit word by n bits (0 <= n < 64). */
function ror(x: bigint, n: number): bigint {
	const shift = BigInt(n);
	return ((x >> shift) | (x << (64n - shift))) & MASK64;
}

/**
 * Load up to 8 bytes into a 64-bit word, byte index i at bit position 8*i
 * (SP 800-232 / reference LOADBYTES).
 */
export function loadBytes(bytes: Uint8Array, offset: number, length: number): bigint {
	let x = 0n;
	for (let i = 0; i < length; i++) {
		x |= BigInt(bytes[offset + i] as number) << BigInt(8 * i);
	}
	return x & MASK64;
}

/**
 * Store the low `length` bytes of a 64-bit word, byte index i from bit position
 * 8*i (SP 800-232 / reference STOREBYTES).
 */
export function storeBytes(out: Uint8Array, offset: number, word: bigint, length: number): void {
	for (let i = 0; i < length; i++) {
		out[offset + i] = Number((word >> BigInt(8 * i)) & 0xffn);
	}
}

/** Padding word: a single 0x01 byte at position i (reference PAD). */
export function pad(i: number): bigint {
	return 0x01n << BigInt(8 * i);
}

/** Clear the low `length` bytes of a word (reference CLEARBYTES). */
export function clearBytes(word: bigint, length: number): bigint {
	let mask = 0n;
	for (let i = 0; i < length; i++) {
		mask |= 0xffn << BigInt(8 * i);
	}
	return word & (~mask & MASK64);
}

/** Domain-separation word: 0x80 at byte position 7 (reference DSEP). */
export const DSEP = 0x80n << BigInt(8 * 7);

/** One Ascon round with the supplied round constant (reference ROUND). */
function round(s: AsconState, c: bigint): void {
	// Addition of round constant.
	s[2] ^= c;
	// Substitution layer (Keccak-style S-box).
	s[0] ^= s[4];
	s[4] ^= s[3];
	s[2] ^= s[1];
	let x0 = s[0] ^ (~s[1] & s[2] & MASK64);
	let x1 = s[1] ^ (~s[2] & s[3] & MASK64);
	let x2 = s[2] ^ (~s[3] & s[4] & MASK64);
	let x3 = s[3] ^ (~s[4] & s[0] & MASK64);
	const x4 = s[4] ^ (~s[0] & s[1] & MASK64);
	x1 ^= x0;
	x0 ^= x4;
	x3 ^= x2;
	x2 = ~x2 & MASK64;
	// Linear diffusion layer.
	s[0] = (x0 ^ ror(x0, 19) ^ ror(x0, 28)) & MASK64;
	s[1] = (x1 ^ ror(x1, 61) ^ ror(x1, 39)) & MASK64;
	s[2] = (x2 ^ ror(x2, 1) ^ ror(x2, 6)) & MASK64;
	s[3] = (x3 ^ ror(x3, 10) ^ ror(x3, 17)) & MASK64;
	s[4] = (x4 ^ ror(x4, 7) ^ ror(x4, 41)) & MASK64;
}

/** The n-round Ascon permutation, n in {6, 8, 12}; uses the schedule tail. */
export function permute(s: AsconState, rounds: number): void {
	const start = ROUND_CONSTANTS_P12.length - rounds;
	for (let i = start; i < ROUND_CONSTANTS_P12.length; i++) {
		round(s, ROUND_CONSTANTS_P12[i] as bigint);
	}
}
