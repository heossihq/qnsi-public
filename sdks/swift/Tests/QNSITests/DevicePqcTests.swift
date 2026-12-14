import XCTest
@testable import QNSI

/// Exercises the REAL CryptoKit ML-KEM / ML-DSA primitives (no mocks). On an OS
/// below the iOS 26 / macOS 26 floor the module must fail CLOSED, which is also
/// asserted here via `isAvailable` gating.
final class DevicePqcTests: XCTestCase {
    func testKemRoundTripAllAlgorithms() throws {
        guard QnsiDevicePqc.isAvailable else {
            // Fail-closed contract on old OS: every op must throw devicePqc.
            XCTAssertThrowsError(try QnsiDevicePqc.generateKemKeyPair(.mlKem768))
            return
        }
        for algorithm in QnsiDevicePqc.KemAlgorithm.allCases {
            let pair = try QnsiDevicePqc.generateKemKeyPair(algorithm)
            XCTAssertEqual(pair.provider, "cryptokit")
            XCTAssertEqual(pair.algorithm, algorithm.rawValue)
            // FIPS 203 encapsulation key sizes: 1184 (ML-KEM-768), 1568 (ML-KEM-1024).
            let expectedSize = algorithm == .mlKem768 ? 1184 : 1568
            XCTAssertEqual(pair.publicKey.count, expectedSize)

            let encap = try QnsiDevicePqc.encapsulate(algorithm, publicKey: pair.publicKey)
            XCTAssertEqual(encap.sharedSecret.count, 32)
            let recovered = try QnsiDevicePqc.decapsulate(
                algorithm, privateSeed: pair.privateSeed, ciphertext: encap.ciphertext
            )
            XCTAssertEqual(recovered, encap.sharedSecret, "\(algorithm.rawValue) shared secrets must match")
        }
    }

    func testKemImplicitRejectionOnTamperedCiphertext() throws {
        guard QnsiDevicePqc.isAvailable else {
            XCTAssertThrowsError(try QnsiDevicePqc.decapsulate(.mlKem768, privateSeed: Data(), ciphertext: Data()))
            return
        }
        let pair = try QnsiDevicePqc.generateKemKeyPair(.mlKem768)
        let encap = try QnsiDevicePqc.encapsulate(.mlKem768, publicKey: pair.publicKey)
        var tampered = encap.ciphertext
        tampered[0] ^= 0xFF
        // FIPS 203 implicit rejection: decapsulation of a tampered ciphertext
        // yields a DIFFERENT secret, never the negotiated one.
        let rejected = try QnsiDevicePqc.decapsulate(
            .mlKem768, privateSeed: pair.privateSeed, ciphertext: tampered
        )
        XCTAssertNotEqual(rejected, encap.sharedSecret)
    }

    func testSignatureRoundTripAllAlgorithms() throws {
        guard QnsiDevicePqc.isAvailable else {
            XCTAssertThrowsError(try QnsiDevicePqc.generateSigningKeyPair(.mlDsa65))
            return
        }
        let message = Data("qnsi swift sdk device pqc".utf8)
        for algorithm in QnsiDevicePqc.SignatureAlgorithm.allCases {
            let pair = try QnsiDevicePqc.generateSigningKeyPair(algorithm)
            // FIPS 204 public key sizes: 1952 (ML-DSA-65), 2592 (ML-DSA-87).
            let expectedSize = algorithm == .mlDsa65 ? 1952 : 2592
            XCTAssertEqual(pair.publicKey.count, expectedSize)

            let signature = try QnsiDevicePqc.sign(algorithm, privateSeed: pair.privateSeed, message: message)
            XCTAssertTrue(
                try QnsiDevicePqc.verify(
                    algorithm, publicKey: pair.publicKey, message: message, signature: signature
                ),
                "\(algorithm.rawValue) genuine signature must verify"
            )

            var tamperedMessage = message
            tamperedMessage[0] ^= 0x01
            XCTAssertFalse(
                try QnsiDevicePqc.verify(
                    algorithm, publicKey: pair.publicKey, message: tamperedMessage, signature: signature
                ),
                "\(algorithm.rawValue) tampered message must NOT verify"
            )

            var tamperedSignature = signature
            tamperedSignature[10] ^= 0xFF
            XCTAssertFalse(
                try QnsiDevicePqc.verify(
                    algorithm, publicKey: pair.publicKey, message: message, signature: tamperedSignature
                ),
                "\(algorithm.rawValue) tampered signature must NOT verify"
            )
        }
    }

    func testSeedReconstructionIsDeterministic() throws {
        guard QnsiDevicePqc.isAvailable else {
            XCTAssertThrowsError(try QnsiDevicePqc.sign(.mlDsa65, privateSeed: Data(), message: Data()))
            return
        }
        let pair = try QnsiDevicePqc.generateSigningKeyPair(.mlDsa65)
        let message = Data("determinism check".utf8)
        // A signature made from the reconstructed key must verify under the
        // ORIGINAL public key, proving the seed reconstructs the same key pair.
        let signature = try QnsiDevicePqc.sign(.mlDsa65, privateSeed: pair.privateSeed, message: message)
        XCTAssertTrue(
            try QnsiDevicePqc.verify(.mlDsa65, publicKey: pair.publicKey, message: message, signature: signature)
        )
    }

    // MARK: Platform floor

    private static let belowFloor = CryptoKitPqcRuntime(os: OperatingSystemVersion(majorVersion: 25, minorVersion: 9, patchVersion: 9))
    private static let atFloor = CryptoKitPqcRuntime(os: OperatingSystemVersion(majorVersion: 26, minorVersion: 0, patchVersion: 0))

    private func assertFailsClosed<T>(_ expression: @autoclosure () throws -> T, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertThrowsError(try expression(), file: file, line: line) { error in
            guard case QnsiError.devicePqc(let message) = error else {
                return XCTFail("expected QnsiError.devicePqc, got \(error)", file: file, line: line)
            }
            XCTAssertEqual(
                message, "CryptoKit PQC requires iOS 26 / macOS 26 or later; failing closed (no classical fallback)",
                file: file, line: line
            )
        }
    }

    func testRuntimeFloorComparison() {
        let floorChecks: [(Int, Int, Int, Bool)] = [
            (25, 9, 9, false), (25, 99, 99, false), (26, 0, 0, true), (26, 0, 1, true), (26, 4, 0, true), (27, 0, 0, true), (0, 0, 0, false),
        ]
        for (major, minor, patch, expected) in floorChecks {
            let runtime = CryptoKitPqcRuntime(os: OperatingSystemVersion(majorVersion: major, minorVersion: minor, patchVersion: patch))
            XCTAssertEqual(runtime.reportsFloor, expected, "\(major).\(minor).\(patch)")
        }
        let running = CryptoKitPqcRuntime.running
        let reported = ProcessInfo.processInfo.operatingSystemVersion
        XCTAssertEqual(running.os.majorVersion, reported.majorVersion)
        XCTAssertEqual(running.os.minorVersion, reported.minorVersion)
        XCTAssertEqual(running.os.patchVersion, reported.patchVersion)
        XCTAssertEqual(QnsiDevicePqc.isAvailable, QnsiDevicePqc.isAvailable(on: running))
        XCTAssertFalse(QnsiDevicePqc.isAvailable(on: Self.belowFloor))
    }

    /// Below the floor every operation throws, even on a host whose CryptoKit has PQC:
    /// there is no classical substitute and no result is fabricated.
    func testBelowFloorRuntimeFailsClosedForEveryOperation() {
        let old = Self.belowFloor
        for kem in QnsiDevicePqc.KemAlgorithm.allCases {
            assertFailsClosed(try QnsiDevicePqc.generateKemKeyPair(kem, on: old))
            assertFailsClosed(try QnsiDevicePqc.encapsulate(kem, publicKey: Data(), on: old))
            assertFailsClosed(try QnsiDevicePqc.decapsulate(kem, privateSeed: Data(), ciphertext: Data(), on: old))
        }
        for signature in QnsiDevicePqc.SignatureAlgorithm.allCases {
            assertFailsClosed(try QnsiDevicePqc.generateSigningKeyPair(signature, on: old))
            assertFailsClosed(try QnsiDevicePqc.sign(signature, privateSeed: Data(), message: Data(), on: old))
            assertFailsClosed(try QnsiDevicePqc.verify(signature, publicKey: Data(), message: Data(), signature: Data(), on: old))
        }
    }

    /// At exactly the floor version the real primitives run (on a host that has them).
    func testAtFloorRuntimeExecutesRealPrimitives() throws {
        guard QnsiDevicePqc.isAvailable else {
            assertFailsClosed(try QnsiDevicePqc.generateKemKeyPair(.mlKem768))
            return
        }
        let runtime = Self.atFloor
        let kem = try QnsiDevicePqc.generateKemKeyPair(.mlKem1024, on: runtime)
        let encap = try QnsiDevicePqc.encapsulate(.mlKem1024, publicKey: kem.publicKey, on: runtime)
        XCTAssertEqual(try QnsiDevicePqc.decapsulate(.mlKem1024, privateSeed: kem.privateSeed, ciphertext: encap.ciphertext, on: runtime), encap.sharedSecret)
        let pair = try QnsiDevicePqc.generateSigningKeyPair(.mlDsa87, on: runtime)
        let message = Data("floor".utf8)
        let signature = try QnsiDevicePqc.sign(.mlDsa87, privateSeed: pair.privateSeed, message: message, on: runtime)
        XCTAssertTrue(try QnsiDevicePqc.verify(.mlDsa87, publicKey: pair.publicKey, message: message, signature: signature, on: runtime))
    }
}
