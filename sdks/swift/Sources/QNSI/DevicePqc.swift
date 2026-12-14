import Foundation
import CryptoKit

/// On-device post-quantum cryptography backed by Apple CryptoKit.
///
/// Every operation here executes the REAL NIST-standardized primitive via the
/// operating system's CryptoKit implementation (Apple corecrypto underneath):
/// ML-KEM-768 / ML-KEM-1024 (FIPS 203) key encapsulation and ML-DSA-65 / ML-DSA-87
/// (FIPS 204) signatures. There is no simulation, no classical substitute, and no
/// silent fallback anywhere on this path: below the OS floor (iOS 26 / macOS 26)
/// every call throws `QnsiError.devicePqc` (fail closed), matching the QNSI
/// platform invariant that failure of PQC never silently becomes classical.
///
/// Results are labelled with `provider == "cryptokit"` so audit trails record
/// which implementation executed the primitive.
public enum QnsiDevicePqc {
    /// The provider label attached to every operation performed by this module.
    public static let provider = "cryptokit"

    /// NIST FIPS 203 ML-KEM parameter sets supported on-device.
    public enum KemAlgorithm: String, Sendable, CaseIterable {
        case mlKem768 = "ml-kem-768"
        case mlKem1024 = "ml-kem-1024"
    }

    /// NIST FIPS 204 ML-DSA parameter sets supported on-device.
    public enum SignatureAlgorithm: String, Sendable, CaseIterable {
        case mlDsa65 = "ml-dsa-65"
        case mlDsa87 = "ml-dsa-87"
    }

    /// A generated key pair. Key material is raw bytes in the NIST wire encoding
    /// (interoperable with liboqs and @noble/post-quantum on the QNSI platform).
    public struct KeyPair: Sendable {
        public let algorithm: String
        public let provider: String
        public let publicKey: Data
        /// For ML-KEM and ML-DSA this is the seed representation, from which
        /// CryptoKit reconstructs the full private key deterministically.
        public let privateSeed: Data
    }

    /// The result of an ML-KEM encapsulation.
    public struct Encapsulation: Sendable {
        public let algorithm: String
        public let provider: String
        public let ciphertext: Data
        public let sharedSecret: Data
    }

    /// Whether CryptoKit PQC is available on this OS (iOS 26+ / macOS 26+).
    public static var isAvailable: Bool {
        isAvailable(on: .running)
    }

    static func isAvailable(on runtime: CryptoKitPqcRuntime) -> Bool {
        guard runtime.reportsFloor, #available(iOS 26.0, macOS 26.0, watchOS 26.0, tvOS 26.0, *) else {
            return false
        }
        return true
    }

    static func unavailable() -> QnsiError {
        .devicePqc(
            message: "CryptoKit PQC requires iOS 26 / macOS 26 or later; failing closed (no classical fallback)"
        )
    }

    // MARK: ML-KEM (FIPS 203)

    /// Generate an ML-KEM key pair on-device.
    public static func generateKemKeyPair(_ algorithm: KemAlgorithm) throws -> KeyPair {
        try generateKemKeyPair(algorithm, on: .running)
    }

    static func generateKemKeyPair(_ algorithm: KemAlgorithm, on runtime: CryptoKitPqcRuntime) throws -> KeyPair {
        guard runtime.reportsFloor, #available(iOS 26.0, macOS 26.0, watchOS 26.0, tvOS 26.0, *) else {
            throw unavailable()
        }
        switch algorithm {
        case .mlKem768:
            let key = try MLKEM768.PrivateKey()
            return KeyPair(
                algorithm: algorithm.rawValue, provider: provider,
                publicKey: key.publicKey.rawRepresentation, privateSeed: key.seedRepresentation
            )
        case .mlKem1024:
            let key = try MLKEM1024.PrivateKey()
            return KeyPair(
                algorithm: algorithm.rawValue, provider: provider,
                publicKey: key.publicKey.rawRepresentation, privateSeed: key.seedRepresentation
            )
        }
    }

    /// Encapsulate to a raw ML-KEM public key, producing a ciphertext and shared secret.
    public static func encapsulate(_ algorithm: KemAlgorithm, publicKey: Data) throws -> Encapsulation {
        try encapsulate(algorithm, publicKey: publicKey, on: .running)
    }

    static func encapsulate(_ algorithm: KemAlgorithm, publicKey: Data, on runtime: CryptoKitPqcRuntime) throws -> Encapsulation {
        guard runtime.reportsFloor, #available(iOS 26.0, macOS 26.0, watchOS 26.0, tvOS 26.0, *) else {
            throw unavailable()
        }
        switch algorithm {
        case .mlKem768:
            let key = try MLKEM768.PublicKey(rawRepresentation: publicKey)
            let result = try key.encapsulate()
            return Encapsulation(
                algorithm: algorithm.rawValue, provider: provider,
                ciphertext: result.encapsulated,
                sharedSecret: result.sharedSecret.withUnsafeBytes { Data($0) }
            )
        case .mlKem1024:
            let key = try MLKEM1024.PublicKey(rawRepresentation: publicKey)
            let result = try key.encapsulate()
            return Encapsulation(
                algorithm: algorithm.rawValue, provider: provider,
                ciphertext: result.encapsulated,
                sharedSecret: result.sharedSecret.withUnsafeBytes { Data($0) }
            )
        }
    }

    /// Decapsulate an ML-KEM ciphertext with the private seed, recovering the shared secret.
    public static func decapsulate(_ algorithm: KemAlgorithm, privateSeed: Data, ciphertext: Data) throws -> Data {
        try decapsulate(algorithm, privateSeed: privateSeed, ciphertext: ciphertext, on: .running)
    }

    static func decapsulate(_ algorithm: KemAlgorithm, privateSeed: Data, ciphertext: Data, on runtime: CryptoKitPqcRuntime) throws -> Data {
        guard runtime.reportsFloor, #available(iOS 26.0, macOS 26.0, watchOS 26.0, tvOS 26.0, *) else {
            throw unavailable()
        }
        switch algorithm {
        case .mlKem768:
            let key = try MLKEM768.PrivateKey(seedRepresentation: privateSeed, publicKey: nil)
            let secret = try key.decapsulate(ciphertext)
            return secret.withUnsafeBytes { Data($0) }
        case .mlKem1024:
            let key = try MLKEM1024.PrivateKey(seedRepresentation: privateSeed, publicKey: nil)
            let secret = try key.decapsulate(ciphertext)
            return secret.withUnsafeBytes { Data($0) }
        }
    }

    // MARK: ML-DSA (FIPS 204)

    /// Generate an ML-DSA key pair on-device.
    public static func generateSigningKeyPair(_ algorithm: SignatureAlgorithm) throws -> KeyPair {
        try generateSigningKeyPair(algorithm, on: .running)
    }

    static func generateSigningKeyPair(_ algorithm: SignatureAlgorithm, on runtime: CryptoKitPqcRuntime) throws -> KeyPair {
        guard runtime.reportsFloor, #available(iOS 26.0, macOS 26.0, watchOS 26.0, tvOS 26.0, *) else {
            throw unavailable()
        }
        switch algorithm {
        case .mlDsa65:
            let key = try MLDSA65.PrivateKey()
            return KeyPair(
                algorithm: algorithm.rawValue, provider: provider,
                publicKey: key.publicKey.rawRepresentation, privateSeed: key.seedRepresentation
            )
        case .mlDsa87:
            let key = try MLDSA87.PrivateKey()
            return KeyPair(
                algorithm: algorithm.rawValue, provider: provider,
                publicKey: key.publicKey.rawRepresentation, privateSeed: key.seedRepresentation
            )
        }
    }

    /// Sign a message with an ML-DSA private seed.
    public static func sign(_ algorithm: SignatureAlgorithm, privateSeed: Data, message: Data) throws -> Data {
        try sign(algorithm, privateSeed: privateSeed, message: message, on: .running)
    }

    static func sign(_ algorithm: SignatureAlgorithm, privateSeed: Data, message: Data, on runtime: CryptoKitPqcRuntime) throws -> Data {
        guard runtime.reportsFloor, #available(iOS 26.0, macOS 26.0, watchOS 26.0, tvOS 26.0, *) else {
            throw unavailable()
        }
        switch algorithm {
        case .mlDsa65:
            let key = try MLDSA65.PrivateKey(seedRepresentation: privateSeed, publicKey: nil)
            return try key.signature(for: message)
        case .mlDsa87:
            let key = try MLDSA87.PrivateKey(seedRepresentation: privateSeed, publicKey: nil)
            return try key.signature(for: message)
        }
    }

    /// Verify an ML-DSA signature against a raw public key.
    public static func verify(
        _ algorithm: SignatureAlgorithm,
        publicKey: Data,
        message: Data,
        signature: Data
    ) throws -> Bool {
        try verify(algorithm, publicKey: publicKey, message: message, signature: signature, on: .running)
    }

    static func verify(
        _ algorithm: SignatureAlgorithm,
        publicKey: Data,
        message: Data,
        signature: Data,
        on runtime: CryptoKitPqcRuntime
    ) throws -> Bool {
        guard runtime.reportsFloor, #available(iOS 26.0, macOS 26.0, watchOS 26.0, tvOS 26.0, *) else {
            throw unavailable()
        }
        switch algorithm {
        case .mlDsa65:
            let key = try MLDSA65.PublicKey(rawRepresentation: publicKey)
            return key.isValidSignature(signature, for: message)
        case .mlDsa87:
            let key = try MLDSA87.PublicKey(rawRepresentation: publicKey)
            return key.isValidSignature(signature, for: message)
        }
    }
}

/// The operating system that CryptoKit PQC operations run on.
///
/// CryptoKit ships ML-KEM and ML-DSA from iOS 26 / macOS 26 / watchOS 26 / tvOS 26, the
/// release in which all four platforms share major version 26. Every PQC entry point
/// requires BOTH this reported version to meet that floor AND the compiler-checked
/// `#available` condition; when either fails the operation throws (fail closed), so the
/// SDK never reports a PQC result it did not compute. `running` reads the real version
/// from `ProcessInfo`; tests construct older versions to exercise the fail-closed path
/// on a host that is itself above the floor.
struct CryptoKitPqcRuntime: Sendable {
    static let floor = OperatingSystemVersion(majorVersion: 26, minorVersion: 0, patchVersion: 0)

    let os: OperatingSystemVersion

    static var running: CryptoKitPqcRuntime {
        CryptoKitPqcRuntime(os: ProcessInfo.processInfo.operatingSystemVersion)
    }

    var reportsFloor: Bool {
        (os.majorVersion, os.minorVersion, os.patchVersion)
            >= (Self.floor.majorVersion, Self.floor.minorVersion, Self.floor.patchVersion)
    }
}
