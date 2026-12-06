/**
 * Ascon-Hash256, Ascon-XOF128, Ascon-CXOF128 (NIST SP 800-232).
 *
 * SP 800-232: https://csrc.nist.gov/pubs/sp/800/232/final (verified 2026-11-05).
 * Algorithm transcribed from the Ascon reference (ascon/ascon-c, commit
 * 446347f21b209f3921c65ece70027c366cbe1693). Proven by the official NIST KATs in
 * ./vectors (LWC_HASH_KAT_128_256.txt, LWC_XOF_KAT_128_512.txt,
 * LWC_CXOF_KAT_128_512.txt); every KAT must pass before the labels ship.
 */
import {
	type AsconState,
	createState,
	loadBytes,
	pad,
	permute,
	storeBytes,
} from "./permutation.js";

export const ASCON_HASH256_BYTES = 32;

const RATE = 8; // Hash / XOF / CXOF absorb and squeeze 8-byte blocks.
const PA = 12;
const PB = 12;

/** Hash256 IV: variant(2) | pa(12)<<16 | pb(12)<<20 | outBits(256)<<24 | rate(8)<<40. */
const HASH256_IV = (2n << 0n) | (12n << 16n) | (12n << 20n) | (256n << 24n) | (8n << 40n);
/** XOF128 IV: variant(3) | pa(12)<<16 | pb(12)<<20 | rate(8)<<40 (no output-length field). */
const XOF128_IV = (3n << 0n) | (12n << 16n) | (12n << 20n) | (8n << 40n);
/** CXOF128 IV: variant(4) | pa(12)<<16 | pb(12)<<20 | rate(8)<<40. */
const CXOF128_IV = (4n << 0n) | (12n << 16n) | (12n << 20n) | (8n << 40n);

function initSponge(iv: bigint): AsconState {
	const s = createState();
	s[0] = iv;
	permute(s, PA);
	return s;
}

/** Absorb an arbitrary-length message into x[0] in 8-byte blocks with padding. */
function absorb(s: AsconState, message: Uint8Array): void {
	let offset = 0;
	let remaining = message.length;
	while (remaining >= RATE) {
		s[0] ^= loadBytes(message, offset, 8);
		permute(s, PB);
		offset += RATE;
		remaining -= RATE;
	}
	s[0] ^= loadBytes(message, offset, remaining);
	s[0] ^= pad(remaining);
	permute(s, PB);
}

/** Squeeze `outputLength` bytes out of x[0] in 8-byte blocks. */
function squeeze(s: AsconState, outputLength: number): Uint8Array {
	const out = new Uint8Array(outputLength);
	let offset = 0;
	let remaining = outputLength;
	while (remaining > RATE) {
		storeBytes(out, offset, s[0], 8);
		permute(s, PB);
		offset += RATE;
		remaining -= RATE;
	}
	storeBytes(out, offset, s[0], remaining);
	return out;
}

/** Ascon-Hash256: fixed 32-byte digest. */
export function asconHash256(message: Uint8Array): Uint8Array {
	const s = initSponge(HASH256_IV);
	absorb(s, message);
	return squeeze(s, ASCON_HASH256_BYTES);
}

/** Ascon-XOF128: extendable-output function, caller-chosen output length. */
export function asconXof128(message: Uint8Array, outputLength: number): Uint8Array {
	if (outputLength < 0) throw new Error("Ascon-XOF128 output length must be non-negative");
	const s = initSponge(XOF128_IV);
	absorb(s, message);
	return squeeze(s, outputLength);
}

/**
 * Ascon-CXOF128: customized extendable-output function. The customization string
 * is length-prefixed (its bit length absorbed into x[0]) and absorbed before the
 * message, per SP 800-232.
 */
export function asconCxof128(
	message: Uint8Array,
	customizationString: Uint8Array,
	outputLength: number,
): Uint8Array {
	if (outputLength < 0) throw new Error("Ascon-CXOF128 output length must be non-negative");
	const s = initSponge(CXOF128_IV);
	// Absorb the customization-string bit length into x[0].
	s[0] ^= BigInt(customizationString.length * 8);
	permute(s, PA);
	absorb(s, customizationString);
	absorb(s, message);
	return squeeze(s, outputLength);
}
