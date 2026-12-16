# qnsi

## 0.4.1

### Changed

- The extension icon and the activity-bar icon are the current QNSI mark, the yellow keyed-ring Q.
  The previous rounded-square Q and the shield glyph are retired.

## 0.4.0

### Fixed

- ML-DSA, FN-DSA and HashML-DSA are no longer reported as quantum-vulnerable DSA, and classical
  `DSA-SHA256` now is.
- The word "des" is no longer reported as the DES cipher.
- Copying a vault secret value, post-quantum readiness and conformance status now work.
- The key picker offers only algorithms QNSI KMS creates keys for. HQC, BIKE and Classic
  McEliece, which KMS refuses, are removed.
- Hover text no longer describes every post-quantum algorithm as NIST-recognized.

### Changed

- The Vault view lists every secret in the workspace instead of only those created here.
- Scanning no longer asks you to sign in.
- AI agent configuration uses the hosted QNSI server.
- Requires VS Code 1.146 or later.

## 0.3.1

### Patch Changes

- Correct the public repository and issue links to the established `heossihq`
  organization.
- Replace stale marketplace copy about the algorithm-family and platform-service
  counts with the current 14-family catalog and count-independent platform copy.
- Align the declared VS Code engine floor with the API types used to build and
  test the extension.

## 0.1.1

### Patch Changes

- Updated dependencies [d9ab7af]
  - @heossihq/qnsi@0.5.3
