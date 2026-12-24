# @heossihq/liboqs-native

## Unreleased

### Patch Changes

- Reject signatures outside the scheme's length bounds in the binding before liboqs reads
  them, as defence in depth independent of upstream liboqs fixes. `Sig.verify` returns
  `false` unless the signature is between `details().minLengthSignature` and
  `details().lengthSignature` bytes (equal for fixed-length schemes; 41 to `lengthSignature`
  for unpadded Falcon-512 and Falcon-1024). `SigStfl.verify` now requires the exact LMS/XMSS
  signature length instead of rejecting only longer signatures. `Sig.details()` gains
  `minLengthSignature`. Threat model:
  `docs/security/liboqs-signature-length-guard-threat-model-2026-12-18.md`.

## 0.16.0

### Minor Changes

- Upgrade the native binding lineage to liboqs 0.16.0 and support its canonical
  SLH-DSA algorithm identifiers.

## 0.0.1

### Patch Changes

- 69b7fc3: Automated changeset generated for staged code updates to keep release workflows fully synchronized.

## 0.0.0

### Patch Changes

- 21efbb6: Automated changeset generated for staged code updates to keep release workflows fully synchronized.
