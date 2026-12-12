//! Local NIST-finalized PQC primitives: ML-KEM (FIPS 203), ML-DSA (FIPS 204) and
//! SLH-DSA (FIPS 205), implemented by the RustCrypto `ml-kem`, `ml-dsa` and
//! `slh-dsa` crates (pure Rust, no native dependency).
//!
//! Until 0.3.x this module wrapped the `oqs` crate. Its newest release on
//! crates.io (`oqs-sys` 0.11.0, 2025-05-01) vendors liboqs 0.13.0 and refuses any
//! other system liboqs, so the Rust SDK could not follow the liboqs 0.17.0 upgrade
//! of the other SDKs (2026-12-11). The owner decision recorded on 2026-11-23 was to
//! move to a maintained provider; this is that move. It also fixes a label defect:
//! the `oqs` 0.11 mapping sent `SLH-DSA-*` names to the pre-standard SPHINCS+
//! variants, which are not FIPS 205.
//!
//! Only the three FIPS standards are offered. Names of pre-standard or retired
//! schemes (Kyber, Dilithium, Falcon, BIKE, FrodoKEM, sntrup761, Classic McEliece,
//! MAYO, HQC, CROSS) fail closed with [`CryptoError::UnknownAlgorithm`].
//!
//! Key encodings:
//! - ML-KEM: encapsulation key in the FIPS 203 byte encoding; decapsulation key as
//!   the FIPS 203 64-byte seed `d || z`.
//! - ML-DSA: verifying key in the FIPS 204 encoding; signing key as the FIPS 204
//!   32-byte seed `xi`.
//! - SLH-DSA: FIPS 205 public and private key encodings.
//!
//! Signatures are FIPS 204 / FIPS 205 "pure" signatures with an empty context.
//! SLH-DSA signing is hedged (fresh `opt_rand`); ML-DSA signing is the FIPS 204
//! deterministic variant.

use getrandom::{rand_core::UnwrapErr, SysRng};
use ml_dsa::{Generate as _, KeyExport as _, Keypair as _, Signer as _, Verifier as _};
use ml_kem::kem::{Decapsulate as _, Encapsulate as _, TryKeyInit as _};
use slh_dsa::signature::RandomizedSigner as _;
use thiserror::Error;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CryptoError {
    #[error("qnsi/crypto: unknown algorithm {0}")]
    UnknownAlgorithm(String),

    #[error("qnsi/crypto: invalid {0}")]
    InvalidInput(&'static str),

    #[error("qnsi/crypto: signature verification failed")]
    VerificationFailed,
}

/// FIPS 203 ML-KEM parameter sets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KemAlgorithm {
    MlKem512,
    MlKem768,
    MlKem1024,
}

/// FIPS 205 SLH-DSA parameter sets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SlhDsaParameterSet {
    Sha2_128s,
    Sha2_128f,
    Sha2_192s,
    Sha2_192f,
    Sha2_256s,
    Sha2_256f,
    Shake128s,
    Shake128f,
    Shake192s,
    Shake192f,
    Shake256s,
    Shake256f,
}

/// FIPS 204 ML-DSA and FIPS 205 SLH-DSA signature algorithms.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SigAlgorithm {
    MlDsa44,
    MlDsa65,
    MlDsa87,
    SlhDsa(SlhDsaParameterSet),
}

/// Resolves a canonical QNSI KEM name to a FIPS 203 parameter set.
pub fn kem_algorithm(name: &str) -> Result<KemAlgorithm, CryptoError> {
    Ok(match name {
        "ML-KEM-512" => KemAlgorithm::MlKem512,
        "ML-KEM-768" => KemAlgorithm::MlKem768,
        "ML-KEM-1024" => KemAlgorithm::MlKem1024,
        other => return Err(CryptoError::UnknownAlgorithm(other.to_string())),
    })
}

/// Resolves a canonical QNSI signature name to a FIPS 204 or FIPS 205 parameter set.
pub fn sig_algorithm(name: &str) -> Result<SigAlgorithm, CryptoError> {
    use SlhDsaParameterSet::*;
    Ok(match name {
        "ML-DSA-44" => SigAlgorithm::MlDsa44,
        "ML-DSA-65" => SigAlgorithm::MlDsa65,
        "ML-DSA-87" => SigAlgorithm::MlDsa87,
        "SLH-DSA-SHA2-128s" => SigAlgorithm::SlhDsa(Sha2_128s),
        "SLH-DSA-SHA2-128f" => SigAlgorithm::SlhDsa(Sha2_128f),
        "SLH-DSA-SHA2-192s" => SigAlgorithm::SlhDsa(Sha2_192s),
        "SLH-DSA-SHA2-192f" => SigAlgorithm::SlhDsa(Sha2_192f),
        "SLH-DSA-SHA2-256s" => SigAlgorithm::SlhDsa(Sha2_256s),
        "SLH-DSA-SHA2-256f" => SigAlgorithm::SlhDsa(Sha2_256f),
        "SLH-DSA-SHAKE-128s" => SigAlgorithm::SlhDsa(Shake128s),
        "SLH-DSA-SHAKE-128f" => SigAlgorithm::SlhDsa(Shake128f),
        "SLH-DSA-SHAKE-192s" => SigAlgorithm::SlhDsa(Shake192s),
        "SLH-DSA-SHAKE-192f" => SigAlgorithm::SlhDsa(Shake192f),
        "SLH-DSA-SHAKE-256s" => SigAlgorithm::SlhDsa(Shake256s),
        "SLH-DSA-SHAKE-256f" => SigAlgorithm::SlhDsa(Shake256f),
        other => return Err(CryptoError::UnknownAlgorithm(other.to_string())),
    })
}

/// The operating-system CSPRNG. Like the crates' own `generate()`, it panics if
/// the OS cannot supply randomness: a key or signature must never be produced
/// from anything weaker.
fn os_rng() -> UnwrapErr<SysRng> {
    UnwrapErr(SysRng)
}

/// A key pair as bytes: `(public_key, secret_key)`.
pub type KeyPairBytes = (Vec<u8>, Vec<u8>);

/// `(public_key, secret_key, ciphertext, shared_secret)`.
pub type KemRoundTrip = (Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>);

/// `(public_key, secret_key, signature)`.
pub type SigRoundTrip = (Vec<u8>, Vec<u8>, Vec<u8>);

macro_rules! ml_kem_ops {
    ($kem:ty) => {{
        fn keypair() -> KeyPairBytes {
            let dk = <ml_kem::DecapsulationKey<$kem> as ml_kem::Generate>::generate_from_rng(
                &mut os_rng(),
            );
            let ek = dk.encapsulation_key().to_bytes();
            let sk = dk.to_bytes();
            (ek.to_vec(), sk.to_vec())
        }
        fn encapsulate(pk: &[u8]) -> Result<(Vec<u8>, Vec<u8>), CryptoError> {
            let ek = ml_kem::EncapsulationKey::<$kem>::new_from_slice(pk)
                .map_err(|_| CryptoError::InvalidInput("ML-KEM encapsulation key"))?;
            let (ct, ss) = ek.encapsulate();
            Ok((ct.to_vec(), ss.to_vec()))
        }
        fn decapsulate(sk: &[u8], ct: &[u8]) -> Result<Vec<u8>, CryptoError> {
            let seed = ml_kem::Seed::try_from(sk)
                .map_err(|_| CryptoError::InvalidInput("ML-KEM decapsulation key"))?;
            let dk = ml_kem::DecapsulationKey::<$kem>::from_seed(seed);
            let ct = ml_kem::kem::Ciphertext::<$kem>::try_from(ct)
                .map_err(|_| CryptoError::InvalidInput("ML-KEM ciphertext"))?;
            Ok(dk.decapsulate(&ct).to_vec())
        }
        (
            keypair as fn() -> _,
            encapsulate as fn(&[u8]) -> _,
            decapsulate as fn(&[u8], &[u8]) -> _,
        )
    }};
}

type KemOps = (
    fn() -> KeyPairBytes,
    fn(&[u8]) -> Result<(Vec<u8>, Vec<u8>), CryptoError>,
    fn(&[u8], &[u8]) -> Result<Vec<u8>, CryptoError>,
);

fn kem_ops(alg: KemAlgorithm) -> KemOps {
    match alg {
        KemAlgorithm::MlKem512 => ml_kem_ops!(ml_kem::MlKem512),
        KemAlgorithm::MlKem768 => ml_kem_ops!(ml_kem::MlKem768),
        KemAlgorithm::MlKem1024 => ml_kem_ops!(ml_kem::MlKem1024),
    }
}

/// Generates an ML-KEM key pair: `(encapsulation_key, decapsulation_key_seed)`.
pub fn kem_keypair(alg: KemAlgorithm) -> KeyPairBytes {
    (kem_ops(alg).0)()
}

/// Encapsulates to an encapsulation key: `(ciphertext, shared_secret)`.
pub fn kem_encapsulate(
    alg: KemAlgorithm,
    public_key: &[u8],
) -> Result<(Vec<u8>, Vec<u8>), CryptoError> {
    (kem_ops(alg).1)(public_key)
}

/// Decapsulates a ciphertext with the 64-byte decapsulation key seed.
///
/// A ciphertext of the right length that was not produced for this key yields an
/// unrelated shared secret (FIPS 203 implicit rejection), not an error.
pub fn kem_decapsulate(
    alg: KemAlgorithm,
    secret_key: &[u8],
    ciphertext: &[u8],
) -> Result<Vec<u8>, CryptoError> {
    (kem_ops(alg).2)(secret_key, ciphertext)
}

macro_rules! ml_dsa_ops {
    ($p:ty) => {{
        fn keypair() -> KeyPairBytes {
            let sk = ml_dsa::SigningKey::<$p>::generate_from_rng(&mut os_rng());
            let vk = sk.verifying_key().to_bytes();
            (vk.to_vec(), sk.to_bytes().to_vec())
        }
        fn sign(sk: &[u8], msg: &[u8]) -> Result<Vec<u8>, CryptoError> {
            let seed = ml_dsa::B32::try_from(sk)
                .map_err(|_| CryptoError::InvalidInput("ML-DSA signing key"))?;
            let sk = ml_dsa::SigningKey::<$p>::from_seed(&seed);
            let sig: ml_dsa::Signature<$p> = sk.sign(msg);
            Ok(sig.encode().to_vec())
        }
        fn verify(pk: &[u8], msg: &[u8], sig: &[u8]) -> Result<(), CryptoError> {
            let enc = ml_dsa::EncodedVerifyingKey::<$p>::try_from(pk)
                .map_err(|_| CryptoError::InvalidInput("ML-DSA verifying key"))?;
            let vk = ml_dsa::VerifyingKey::<$p>::decode(&enc);
            let enc_sig = ml_dsa::EncodedSignature::<$p>::try_from(sig)
                .map_err(|_| CryptoError::VerificationFailed)?;
            let sig =
                ml_dsa::Signature::<$p>::decode(&enc_sig).ok_or(CryptoError::VerificationFailed)?;
            vk.verify(msg, &sig)
                .map_err(|_| CryptoError::VerificationFailed)
        }
        (
            keypair as fn() -> _,
            sign as fn(&[u8], &[u8]) -> _,
            verify as fn(&[u8], &[u8], &[u8]) -> _,
        )
    }};
}

macro_rules! slh_dsa_ops {
    ($p:ty) => {{
        fn keypair() -> KeyPairBytes {
            let sk = slh_dsa::SigningKey::<$p>::new(&mut os_rng());
            let vk = sk.verifying_key().to_bytes();
            (vk.to_vec(), sk.to_bytes().to_vec())
        }
        fn sign(sk: &[u8], msg: &[u8]) -> Result<Vec<u8>, CryptoError> {
            let sk = slh_dsa::SigningKey::<$p>::try_from(sk)
                .map_err(|_| CryptoError::InvalidInput("SLH-DSA signing key"))?;
            // Pure FIPS 205 signature, empty context, hedged with fresh opt_rand.
            let sig: slh_dsa::Signature<$p> = sk.sign_with_rng(&mut os_rng(), msg);
            Ok(sig.to_bytes().to_vec())
        }
        fn verify(pk: &[u8], msg: &[u8], sig: &[u8]) -> Result<(), CryptoError> {
            let vk = slh_dsa::VerifyingKey::<$p>::try_from(pk)
                .map_err(|_| CryptoError::InvalidInput("SLH-DSA verifying key"))?;
            let sig = slh_dsa::Signature::<$p>::try_from(sig)
                .map_err(|_| CryptoError::VerificationFailed)?;
            vk.try_verify_with_context(msg, &[], &sig)
                .map_err(|_| CryptoError::VerificationFailed)
        }
        (
            keypair as fn() -> _,
            sign as fn(&[u8], &[u8]) -> _,
            verify as fn(&[u8], &[u8], &[u8]) -> _,
        )
    }};
}

type SigOps = (
    fn() -> KeyPairBytes,
    fn(&[u8], &[u8]) -> Result<Vec<u8>, CryptoError>,
    fn(&[u8], &[u8], &[u8]) -> Result<(), CryptoError>,
);

fn sig_ops(alg: SigAlgorithm) -> SigOps {
    use SlhDsaParameterSet::*;
    match alg {
        SigAlgorithm::MlDsa44 => ml_dsa_ops!(ml_dsa::MlDsa44),
        SigAlgorithm::MlDsa65 => ml_dsa_ops!(ml_dsa::MlDsa65),
        SigAlgorithm::MlDsa87 => ml_dsa_ops!(ml_dsa::MlDsa87),
        SigAlgorithm::SlhDsa(Sha2_128s) => slh_dsa_ops!(slh_dsa::Sha2_128s),
        SigAlgorithm::SlhDsa(Sha2_128f) => slh_dsa_ops!(slh_dsa::Sha2_128f),
        SigAlgorithm::SlhDsa(Sha2_192s) => slh_dsa_ops!(slh_dsa::Sha2_192s),
        SigAlgorithm::SlhDsa(Sha2_192f) => slh_dsa_ops!(slh_dsa::Sha2_192f),
        SigAlgorithm::SlhDsa(Sha2_256s) => slh_dsa_ops!(slh_dsa::Sha2_256s),
        SigAlgorithm::SlhDsa(Sha2_256f) => slh_dsa_ops!(slh_dsa::Sha2_256f),
        SigAlgorithm::SlhDsa(Shake128s) => slh_dsa_ops!(slh_dsa::Shake128s),
        SigAlgorithm::SlhDsa(Shake128f) => slh_dsa_ops!(slh_dsa::Shake128f),
        SigAlgorithm::SlhDsa(Shake192s) => slh_dsa_ops!(slh_dsa::Shake192s),
        SigAlgorithm::SlhDsa(Shake192f) => slh_dsa_ops!(slh_dsa::Shake192f),
        SigAlgorithm::SlhDsa(Shake256s) => slh_dsa_ops!(slh_dsa::Shake256s),
        SigAlgorithm::SlhDsa(Shake256f) => slh_dsa_ops!(slh_dsa::Shake256f),
    }
}

/// Generates a signature key pair: `(public_key, secret_key)`.
pub fn sig_keypair(alg: SigAlgorithm) -> KeyPairBytes {
    (sig_ops(alg).0)()
}

/// Signs a message (pure signature, empty context).
pub fn sign(alg: SigAlgorithm, secret_key: &[u8], message: &[u8]) -> Result<Vec<u8>, CryptoError> {
    (sig_ops(alg).1)(secret_key, message)
}

/// Verifies a signature. Returns [`CryptoError::VerificationFailed`] for any
/// signature that does not verify, including one of the wrong length.
pub fn verify(
    alg: SigAlgorithm,
    public_key: &[u8],
    message: &[u8],
    signature: &[u8],
) -> Result<(), CryptoError> {
    (sig_ops(alg).2)(public_key, message, signature)
}

/// Convenience round-trip: KEM keygen + encapsulate + decapsulate.
///
/// Returns `(public_key, secret_key, ciphertext, shared_secret)`; `shared_secret`
/// is the decapsulation of `ciphertext` with `secret_key`, so a caller comparing it
/// with the encapsulator's secret checks the full round trip.
pub fn kem_round_trip(name: &str) -> Result<KemRoundTrip, CryptoError> {
    let alg = kem_algorithm(name)?;
    let (pk, sk) = kem_keypair(alg);
    let (ct, _) =
        kem_encapsulate(alg, &pk).expect("kem_keypair returns a well-formed encapsulation key");
    let ss =
        kem_decapsulate(alg, &sk, &ct).expect("kem_encapsulate returns a well-formed ciphertext");
    Ok((pk, sk, ct, ss))
}

/// Convenience round-trip: signature keygen + sign + verify.
pub fn sig_round_trip(name: &str, message: &[u8]) -> Result<SigRoundTrip, CryptoError> {
    let alg = sig_algorithm(name)?;
    let (pk, sk) = sig_keypair(alg);
    let signature = sign(alg, &sk, message).expect("sig_keypair returns a well-formed signing key");
    verify(alg, &pk, message, &signature).map(|()| (pk, sk, signature))
}
