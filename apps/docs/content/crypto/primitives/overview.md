---

title: PQC Primitives Overview
version: 0.0.1
last_updated: 2026-12-07
copyright: © 2025 HEOSSI. All rights reserved.
license: BSL-1.1
source_files:

- /packages/cryptography/src/provider.ts
- /packages/shared-kernel/src/jwt.ts
- /services/kms-service/src/modules/keys/kem-envelope.ts

---

# PQC Primitives Overview

QNSI implements the NIST post-quantum standards ML-KEM (FIPS 203), ML-DSA (FIPS 204) and SLH-DSA (FIPS 205) through the `@heossihq/qnsi-cryptography` package. API parameters, configuration values and JWT headers use the algorithm identifiers below, which keep the pre-standard family names (Kyber, Dilithium, SPHINCS+, Falcon). Each row gives the standard name the identifier stands for.

## Supported Algorithms

The `PqcAlgorithm` type in `packages/cryptography/src/provider.ts` names every algorithm identifier the provider knows. HQC is named there only so it can be refused: QNSI does not offer HQC, and its liboqs build compiles HQC and Classic McEliece out (Classic McEliece was retired on 2026-12-11). Which of the offered algorithms a workspace may use is set by its crypto policy. KMS keys are narrower: key-encapsulation keys are ML-KEM or FrodoKEM only, and HQC, BIKE, NTRU and sntrup761 are refused.

## Key Encapsulation (KEM): ML-KEM, FIPS 203

| Identifier   | Standard name | NIST category | Use case            |
| ------------ | ------------- | ------------- | ------------------- |
| `kyber-512`  | ML-KEM-512    | 1             | Development/testing |
| `kyber-768`  | ML-KEM-768    | 3             | Production default  |
| `kyber-1024` | ML-KEM-1024   | 5             | Maximum security    |

## Signature Algorithms

| Identifier                  | Standard name                       | JWT header                                       | NIST category | Use case                        |
| --------------------------- | ----------------------------------- | ------------------------------------------------ | ------------- | ------------------------------- |
| `dilithium-2`               | ML-DSA-44 (FIPS 204)                | `Dilithium2` today, `ML-DSA-44` after the switch | 2             | JWT signing (default)           |
| `dilithium-3`               | ML-DSA-65 (FIPS 204)                | `Dilithium3` today, `ML-DSA-65` after the switch | 3             | High-security tokens            |
| `dilithium-5`               | ML-DSA-87 (FIPS 204)                | `Dilithium5` today, `ML-DSA-87` after the switch | 5             | Maximum security                |
| `sphincs-shake-128f-simple` | SLH-DSA-SHAKE-128f (FIPS 205)       | none (not a JOSE algorithm)                      | 1             | Stateless hash-based            |
| `sphincs-shake-256f-simple` | SLH-DSA-SHAKE-256f (FIPS 205)       | none (not a JOSE algorithm)                      | 5             | Stateless hash-based            |
| `falcon-512`                | FN-DSA-512 (FIPS 206, unpublished)  | none (not a JOSE algorithm)                      | 1             | Size-constrained                |
| `falcon-1024`               | FN-DSA-1024 (FIPS 206, unpublished) | none (not a JOSE algorithm)                      | 5             | Size-constrained, high security |

auth-service tokens carry the legacy JWT headers `Dilithium2`, `Dilithium3` and `Dilithium5` until the RFC 9964 signer switch is completed in production; after the switch they carry the RFC 9964 identifiers `ML-DSA-44`, `ML-DSA-65` and `ML-DSA-87` ([RFC 9964](https://www.rfc-editor.org/info/rfc9964)). Verifiers accept both names during the deprecation window. auth-service publishes each verification key as an RFC 9964 `AKP` JWK in the `jwk` member of `GET /auth/jwt/public-key`. Only these three ML-DSA algorithms have registered JOSE identifiers, so QNSI refuses to sign or verify JWTs with SLH-DSA, FN-DSA or any other algorithm.

The provider also accepts the other SLH-DSA parameter sets (SHA2 and SHAKE, 128/192/256, fast `f` and small `s`) under the same `sphincs-<hash>-<level><f|s>-simple` pattern. FN-DSA is not yet a standard: NIST selected Falcon and is still writing FIPS 206, which has not been published.

## QNSI Defaults

From `services/auth-service/src/config/env.ts`:

| Setting                            | Default Value |
| ---------------------------------- | ------------- |
| `JWT_SIGNING_ALGORITHM`            | `dilithium-2` |
| `AUTH_PQC_TLS_KEM_ALGORITHM`       | `kyber-768`   |
| `AUTH_PQC_TLS_SIGNATURE_ALGORITHM` | `dilithium-2` |

## Provider Interface

```typescript
// Source: packages/cryptography/src/provider.ts
interface PqcProvider {
	readonly name: string;
	generateKeyPair(options: GenerateKeyPairOptions): Promise<{ keyPair: PqcKeyPair }>;
	encapsulate(options: EncapsulateOptions): Promise<EncapsulationResult>;
	decapsulate(options: DecapsulateOptions): Promise<Uint8Array>;
	sign(options: SignOptions): Promise<SignatureResult>;
	verify(options: VerifyOptions): Promise<boolean>;
	hash(data: Uint8Array, algorithm?: string): Promise<HashResult>;
}
```

## Implementation

- **Production**: `liboqs` provider via `@heossihq/liboqs-native` 0.17.0 (Open Quantum Safe liboqs 0.17.0, static build with `cmake -GNinja -DOQS_USE_OPENSSL=ON -DOQS_BUILD_SHARED_LIBS=OFF -DCMAKE_BUILD_TYPE=Release -DOQS_ENABLE_SIG_STFL_LMS=ON -DOQS_ENABLE_SIG_STFL_XMSS=ON -DOQS_ENABLE_KEM_CLASSIC_MCELIECE=OFF -DOQS_ENABLE_KEM_HQC=OFF`, defined in `tooling/docker/liboqs-builder-base.Dockerfile` and recompiled on backend Docker builds)
- **Cross-verification secondary**: `@noble/post-quantum` 0.7.1 (pure-JS) registered alongside liboqs in `kms-service` + `audit-service` for dual-provider attestation on Maximum / Government policy tiers
- **Browser SDK**: `@noble/post-quantum` (pure-JS, no native bindings)
- **Testing**: `deterministic-pqc` provider for reproducible tests; NIST ACVP test-vector harness at `apps/web/scripts/run-nist-acvp-conformance.ts`
- Constant-time implementations
- Side-channel resistance

## NIST ACVP conformance evidence

- **noble** 0.7.1 (cross-verification reference): every ML-KEM, ML-DSA and SLH-DSA FIPS vector set in NIST ACVP-Server v1.1.0.44, including ML-KEM encapsulation/decapsulation with the §7.2/§7.3 input checks, the FIPS 203 and FIPS 204 tr1 revisions, and ML-DSA and SLH-DSA signature generation and verification: 2,675 passed, 0 failed. 409 vectors are recorded as not applicable, not passed: they ask for external pre-hash modes that QNSI policy refuses (a pre-hash weaker than the parameter set).
- **liboqs** 0.17.0 (primary production engine): 240/240 ML-KEM ACVP test cases passed via the `OQS_KEM_keypair_derand` and `OQS_KEM_encaps_derand` bindings in `@heossihq/liboqs-native`. The 195 signature key-generation tests (ML-DSA, SLH-DSA) are deferred, not failed, because liboqs does not yet expose `OQS_SIG_keypair_derand`; a change is proposed upstream at [open-quantum-safe/liboqs](https://github.com/open-quantum-safe/liboqs).
- Live evidence renders at [https://qnsi.heossi.com/verify/conformance](https://qnsi.heossi.com/verify/conformance) with a SHA-3-256 tamper digest binding the evidence JSON.
- **Attack and edge-case vectors**: the noble provider is also tested against the C2SP [Wycheproof](https://github.com/C2SP/wycheproof) and [CCTV](https://github.com/C2SP/CCTV) vectors for ML-KEM and ML-DSA (malformed keys, invalid ciphertexts, signature edge cases), pinned by commit: 5,467 passed, 0 failed, 3 not applicable (CCTV key-generation cases written for the FIPS 203 initial public draft). Evidence: [wycheproof-cctv-latest.json](https://qnsi.heossi.com/pqc-evidence/wycheproof-cctv-latest.json), section [Attack vectors](https://qnsi.heossi.com/verify/conformance#attack-vectors).
- These are self-run results against public vectors. They are not a CAVP certificate.

## Entropy chain

- **CSPRNG path (default + strict tiers)**: OpenSSL SP 800-90A AES-CTR-DRBG seeded from Linux `getrandom(2)` which mixes Intel RDRAND/RDSEED (x86_64) / ARM TRNG (Graviton) / AWS Nitro Security Chip TRNG. liboqs is built with `OQS_USE_OPENSSL=ON` so `randombytes()` calls route through the same OpenSSL DRBG.
- **HSM-DRBG path (maximum + government tiers)**: customer-managed FIPS 140-3 L3 HSM via PKCS#11 (8 supported vendors).
- **QRNG mix-in path (sales-assisted add-on `byoh-qrng-mixin`)**: customer-supplied QRNG mixed into the HSM DRBG seed per NIST SP 800-90C RBG3 prediction-resistance reseed.
- Full chain documentation at [https://qnsi.heossi.com/trust/entropy](https://qnsi.heossi.com/trust/entropy).
