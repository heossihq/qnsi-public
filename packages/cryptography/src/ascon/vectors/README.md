# Ascon SP 800-232 known-answer test vectors

These are the official Ascon known-answer test (KAT) vector files used to prove the
`packages/cryptography/src/ascon` implementation against NIST SP 800-232,
Ascon-Based Lightweight Cryptography Standards for Constrained Devices (final,
published 2025-08-13): https://csrc.nist.gov/pubs/sp/800/232/final.

## Provenance

- Source repository: `ascon/ascon-c`
  (https://github.com/ascon/ascon-c), whose README states the code is standardized
  as NIST SP 800-232.
- Pinned commit: `446347f21b209f3921c65ece70027c366cbe1693`
- Retrieved: 2026-11-05

## Files and SHA-256

| File                       | Function      | SHA-256                                                            |
| -------------------------- | ------------- | ------------------------------------------------------------------ |
| `LWC_AEAD_KAT_128_128.txt` | Ascon-AEAD128 | `bbbc34692fe05e5fda0a3b025585622ab3e3747495e5e3655b29aae8c2a4bd33` |
| `LWC_HASH_KAT_128_256.txt` | Ascon-Hash256 | `b7d6fbc51362f0d62bc7e57b21f3e83242983434a7c92320a4956d915749df17` |
| `LWC_XOF_KAT_128_512.txt`  | Ascon-XOF128  | `d7f5a23f37fc969896e48246700bc859fa324f2d309164043361376068e30852` |
| `LWC_CXOF_KAT_128_512.txt` | Ascon-CXOF128 | `abcbb0cc851a7f9cfc5ea2bcaf3eba5b2056e37fcb8ce541ceda1d1b960fc9dc` |

The test suite (`../ascon.kat.test.ts`) parses these files and REQUIRES every
vector to pass. If any KAT fails, the tests fail and the Ascon labels must not be
presented as SP 800-232 conformant.
