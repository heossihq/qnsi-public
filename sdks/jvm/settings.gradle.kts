rootProject.name = "qnsi"
// Optional on-device PQC module (Bouncy Castle ML-KEM / ML-DSA key generation,
// signing, encapsulation), published as com.heossi:qnsi-crypto. The core artifact
// uses Bouncy Castle only for the ML-DSA-65 webhook signature verifier.
include(":crypto")
