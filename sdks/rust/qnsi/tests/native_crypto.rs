#![cfg(feature = "crypto")]

use qnsi::crypto::{
    kem_algorithm, kem_decapsulate, kem_encapsulate, kem_keypair, kem_round_trip, sig_algorithm,
    sig_round_trip, sign, verify, CryptoError, KemAlgorithm, SigAlgorithm,
};

#[test]
fn ml_kem_round_trips_at_fips_203_sizes_and_rejects_tampering() {
    // (name, encapsulation key, ciphertext) bytes per FIPS 203 Table 3.
    for (name, ek_len, ct_len) in [
        ("ML-KEM-512", 800, 768),
        ("ML-KEM-768", 1184, 1088),
        ("ML-KEM-1024", 1568, 1568),
    ] {
        let (pk, sk, mut ciphertext, shared_secret) = kem_round_trip(name).unwrap();
        assert_eq!(pk.len(), ek_len, "{name} encapsulation key");
        assert_eq!(sk.len(), 64, "{name} decapsulation key seed d || z");
        assert_eq!(ciphertext.len(), ct_len, "{name} ciphertext");
        assert_eq!(shared_secret.len(), 32);

        let alg = kem_algorithm(name).unwrap();
        assert_eq!(
            kem_decapsulate(alg, &sk, &ciphertext).unwrap(),
            shared_secret
        );

        // FIPS 203 implicit rejection: a modified ciphertext decapsulates to an
        // unrelated secret instead of an error.
        ciphertext[0] ^= 1;
        assert_ne!(
            kem_decapsulate(alg, &sk, &ciphertext).unwrap(),
            shared_secret
        );

        // A different key pair cannot recover the secret.
        let (_, other_sk) = kem_keypair(alg);
        ciphertext[0] ^= 1;
        assert_ne!(
            kem_decapsulate(alg, &other_sk, &ciphertext).unwrap(),
            shared_secret
        );

        assert!(matches!(
            kem_encapsulate(alg, &[]),
            Err(CryptoError::InvalidInput(_))
        ));
        assert!(matches!(
            kem_decapsulate(alg, &[], &ciphertext),
            Err(CryptoError::InvalidInput(_))
        ));
        assert!(matches!(
            kem_decapsulate(alg, &sk, &[]),
            Err(CryptoError::InvalidInput(_))
        ));
    }
    assert!(kem_round_trip("not-an-algorithm").is_err());
}

fn assert_signature_contract(name: &str, pk_len: usize, sig_len: usize) {
    for message in [b"QNSI signature verification".as_slice(), b"".as_slice()] {
        let (pk, sk, mut signature) = sig_round_trip(name, message).unwrap();
        assert_eq!(pk.len(), pk_len, "{name} public key");
        assert_eq!(signature.len(), sig_len, "{name} signature");
        let alg = sig_algorithm(name).unwrap();
        verify(alg, &pk, message, &signature).unwrap();
        assert_eq!(
            verify(alg, &pk, b"changed", &signature),
            Err(CryptoError::VerificationFailed)
        );
        let (other_pk, _) = qnsi::crypto::sig_keypair(alg);
        assert_eq!(
            verify(alg, &other_pk, message, &signature),
            Err(CryptoError::VerificationFailed)
        );
        // A short signature must be rejected before any verification work.
        assert_eq!(
            verify(alg, &pk, message, &signature[..signature.len() - 1]),
            Err(CryptoError::VerificationFailed)
        );
        assert_eq!(
            verify(alg, &pk, message, &[]),
            Err(CryptoError::VerificationFailed)
        );
        signature[sig_len / 2] ^= 1;
        assert_eq!(
            verify(alg, &pk, message, &signature),
            Err(CryptoError::VerificationFailed)
        );
        assert!(matches!(
            sign(alg, &[], message),
            Err(CryptoError::InvalidInput(_))
        ));
        assert!(matches!(
            verify(alg, &[], message, &signature),
            Err(CryptoError::InvalidInput(_))
        ));
        let _ = sk;
    }
}

#[test]
fn ml_dsa_round_trips_at_fips_204_sizes_and_rejects_tampering() {
    // (name, public key, signature) bytes per FIPS 204 Table 2.
    for (name, pk_len, sig_len) in [
        ("ML-DSA-44", 1312, 2420),
        ("ML-DSA-65", 1952, 3309),
        ("ML-DSA-87", 2592, 4627),
    ] {
        assert_signature_contract(name, pk_len, sig_len);

        // Right length, invalid encoding: an all-0xFF hint section cannot decode
        // (FIPS 204 Algorithm 21), so verification fails before any arithmetic.
        let alg = sig_algorithm(name).unwrap();
        let (pk, _) = qnsi::crypto::sig_keypair(alg);
        assert_eq!(
            verify(alg, &pk, b"message", &vec![0xFF; sig_len]),
            Err(CryptoError::VerificationFailed)
        );
    }
    assert!(sig_round_trip("not-an-algorithm", b"message").is_err());
}

#[test]
fn slh_dsa_round_trips_every_fips_205_parameter_set() {
    // (name, public key, signature) bytes per FIPS 205 Table 2.
    for (name, pk_len, sig_len) in [
        ("SLH-DSA-SHA2-128s", 32, 7856),
        ("SLH-DSA-SHAKE-128s", 32, 7856),
        ("SLH-DSA-SHA2-128f", 32, 17088),
        ("SLH-DSA-SHAKE-128f", 32, 17088),
        ("SLH-DSA-SHA2-192s", 48, 16224),
        ("SLH-DSA-SHAKE-192s", 48, 16224),
        ("SLH-DSA-SHA2-192f", 48, 35664),
        ("SLH-DSA-SHAKE-192f", 48, 35664),
        ("SLH-DSA-SHA2-256s", 64, 29792),
        ("SLH-DSA-SHAKE-256s", 64, 29792),
        ("SLH-DSA-SHA2-256f", 64, 49856),
        ("SLH-DSA-SHAKE-256f", 64, 49856),
    ] {
        assert!(matches!(
            sig_algorithm(name).unwrap(),
            SigAlgorithm::SlhDsa(_)
        ));
        assert_signature_contract(name, pk_len, sig_len);
    }
}

#[test]
fn resolves_only_nist_finalized_names() {
    assert_eq!(kem_algorithm("ML-KEM-768").unwrap(), KemAlgorithm::MlKem768);
    assert_eq!(sig_algorithm("ML-DSA-65").unwrap(), SigAlgorithm::MlDsa65);
    // Pre-standard, retired or never-offered schemes fail closed.
    for name in [
        "Kyber512",
        "Kyber768",
        "Kyber1024",
        "HQC-128",
        "HQC-1",
        "BIKE-L1",
        "FrodoKEM-640-AES",
        "sntrup761",
        "Classic-McEliece-348864",
        "Classic-McEliece-8192128f",
    ] {
        assert_eq!(
            kem_algorithm(name),
            Err(CryptoError::UnknownAlgorithm(name.to_string())),
            "{name}"
        );
    }
    for name in [
        "Dilithium2",
        "Dilithium3",
        "Dilithium5",
        "Falcon-512",
        "Falcon-1024",
        "MAYO-1",
        "MAYO-5",
        "SPHINCS+-SHA2-128f-simple",
    ] {
        assert_eq!(
            sig_algorithm(name),
            Err(CryptoError::UnknownAlgorithm(name.to_string())),
            "{name}"
        );
    }
}

#[test]
fn cross_signatures_removed_fail_closed() {
    // CROSS (cross-rsdp-*/cross-rsdpg-*) was removed outright 2026-11-05; every
    // CROSS name must now resolve to UnknownAlgorithm (fail closed).
    for name in [
        "cross-rsdp-128-balanced",
        "cross-rsdp-128-fast",
        "cross-rsdp-128-small",
        "cross-rsdp-192-balanced",
        "cross-rsdp-192-fast",
        "cross-rsdp-192-small",
        "cross-rsdp-256-balanced",
        "cross-rsdp-256-fast",
        "cross-rsdp-256-small",
        "cross-rsdpg-128-balanced",
        "cross-rsdpg-128-fast",
        "cross-rsdpg-128-small",
        "cross-rsdpg-192-balanced",
        "cross-rsdpg-192-fast",
        "cross-rsdpg-192-small",
        "cross-rsdpg-256-balanced",
        "cross-rsdpg-256-fast",
        "cross-rsdpg-256-small",
    ] {
        assert!(
            sig_algorithm(name).is_err(),
            "CROSS signature {name} must be rejected after removal"
        );
    }
}
