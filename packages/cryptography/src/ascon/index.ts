/**
 * Ascon-based lightweight cryptography, NIST SP 800-232 (final, 2025-08-13).
 *
 * https://csrc.nist.gov/pubs/sp/800/232/final (verified 2026-11-05).
 *
 * This module implements the four SP 800-232 functions: the AEAD scheme
 * Ascon-AEAD128, the hash function Ascon-Hash256, and the extendable-output
 * functions Ascon-XOF128 and Ascon-CXOF128. The algorithms are proven against the
 * official NIST known-answer tests committed under ./vectors; the "Ascon" /
 * "SP 800-232" labels are earned only because those KATs pass (a label is a claim).
 *
 * These primitives are standardized by NIST but the implementation is NOT a
 * CAVP/CMVP-validated module. Intended as a lightweight AEAD/hash family for
 * constrained (IoT / OT) use; it is OFF by default in policy tiers and opt-in.
 * The 128-bit AEAD nonce MUST NEVER be reused with the same key.
 */
export {
	ASCON_AEAD128_KEY_BYTES,
	ASCON_AEAD128_NONCE_BYTES,
	ASCON_AEAD128_TAG_BYTES,
	asconAead128Decrypt,
	asconAead128Encrypt,
} from "./aead.js";
export {
	ASCON_HASH256_BYTES,
	asconCxof128,
	asconHash256,
	asconXof128,
} from "./hash.js";
