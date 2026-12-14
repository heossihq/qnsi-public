import Foundation
import CryptoKit

/// A verified, parsed QNSI webhook delivery.
///
/// Returned only after the ML-DSA-65 signature has verified against a trusted key.
public struct QnsiWebhookEvent: Sendable, Equatable {
    /// `X-QNSI-Webhook-Id`: stable across retries; use it for de-duplication.
    public let webhookId: String
    /// `event_id` from the signed body.
    public let eventId: String
    /// `event_type` from the signed body.
    public let eventType: String
    /// `occurred_at` from the signed body, or nil when the body does not carry it.
    public let occurredAt: String?
    /// `tenant_id` from the signed body, or nil when the body does not carry it.
    public let tenantId: String?
    /// `api_version` from the signed body, or nil when the body does not carry it.
    public let apiVersion: String?
    /// `payload` from the signed body; an empty object when the body does not carry one.
    public let payload: [String: JSONValue]
    /// `X-QNSI-Signature-Key-Id` of the trusted key that verified the signature.
    public let keyId: String
}

/// Webhook signature verification and typed event parsing.
///
/// Every QNSI webhook delivery is signed with ML-DSA-65 (FIPS 204, pure mode, empty
/// context) by the platform webhook signing key. The signed message binds the delivery
/// id and timestamp to the exact body bytes:
///
///     "qnsi-webhook-v1" LF <X-QNSI-Webhook-Id> LF <X-QNSI-Webhook-Timestamp> LF <raw body>
///
/// Receivers verify with the published PUBLIC key, so a receiver holds nothing secret.
/// Verification runs in Apple CryptoKit (`MLDSA65.PublicKey.isValidSignature(_:for:context:)`)
/// and therefore needs iOS 26 / macOS 26 or later. Below that floor every verification
/// throws `QnsiError.webhook` (fail closed); it never reports a delivery as verified.
///
/// Always pass the **raw request body bytes** exactly as received, before any JSON parsing.
public enum QnsiWebhooks {
    /// Signature algorithm carried in the `X-QNSI-Signature` header prefix.
    public static let signatureAlgorithm = "ML-DSA-65"
    /// Version tag at the start of the signed message.
    public static let signatureVersion = "qnsi-webhook-v1"
    /// Default replay-protection window: 5 minutes.
    public static let maxWebhookSkew: TimeInterval = 5 * 60

    /// FIPS 204 ML-DSA-65 public key size in bytes.
    public static let publicKeyByteCount = 1952
    /// FIPS 204 ML-DSA-65 signature size in bytes.
    public static let signatureByteCount = 3309

    /// Webhook header names (HTTP header names are case-insensitive; lookups here are too).
    public enum Header {
        public static let webhookId = "X-QNSI-Webhook-Id"
        public static let timestamp = "X-QNSI-Webhook-Timestamp"
        public static let eventType = "X-QNSI-Event-Type"
        public static let signatureKeyId = "X-QNSI-Signature-Key-Id"
        public static let signature = "X-QNSI-Signature"
    }

    /// Key id of the production QNSI webhook signing key.
    public static let productionKeyId = "qnsi-webhook-2026-12"

    /// Production webhook signing PUBLIC key (ML-DSA-65, 1952 bytes, standard base64).
    /// SHA3-256 of the decoded key:
    /// `13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5`.
    static let productionPublicKeyBase64 = [
        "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",
        "VjKakCeyYa0=",
    ].joined()

    /// The trusted key set used when the caller passes none: exactly the production
    /// QNSI webhook signing key, keyed by its key id.
    public static var defaultTrustedKeys: [String: Data] {
        decodeTrustedKeys([productionKeyId: productionPublicKeyBase64])
    }

    /// Decode a key id to base64 public key map. An entry that is not valid base64 is
    /// left out of the result, so a delivery naming its key id fails closed with
    /// "unknown signing key id" instead of being checked against substituted bytes.
    static func decodeTrustedKeys(_ base64Keys: [String: String]) -> [String: Data] {
        base64Keys.compactMapValues { Data(base64Encoded: $0) }
    }

    private static let signaturePrefix = signatureAlgorithm + "="

    /// Verify a webhook delivery and return its typed event.
    ///
    /// - Parameters:
    ///   - body: the raw request body bytes, exactly as received.
    ///   - headers: the request headers; names are matched case-insensitively.
    ///   - trustedKeys: key id to raw 1952-byte ML-DSA-65 public key. When nil, the
    ///     production key set (`defaultTrustedKeys`) is used. When given, ONLY this map
    ///     is trusted; it is never merged with the defaults.
    ///   - maxSkew: maximum allowed distance between `now` and the delivery timestamp.
    ///   - now: the current time.
    /// - Throws: `QnsiError.webhook` with the reason for every failure.
    public static func verify(
        body: Data,
        headers: [String: String],
        trustedKeys: [String: Data]? = nil,
        maxSkew: TimeInterval = maxWebhookSkew,
        now: Date = Date()
    ) throws -> QnsiWebhookEvent {
        try verify(
            body: body,
            webhookId: header(Header.webhookId, in: headers),
            timestamp: header(Header.timestamp, in: headers),
            signatureHeader: header(Header.signature, in: headers),
            keyId: header(Header.signatureKeyId, in: headers),
            eventTypeHeader: header(Header.eventType, in: headers),
            trustedKeys: trustedKeys,
            maxSkew: maxSkew,
            now: now
        )
    }

    /// Verify a webhook delivery from individual header values and return its typed event.
    ///
    /// Same contract as `verify(body:headers:trustedKeys:maxSkew:now:)`; a nil or empty
    /// required value is rejected. `eventTypeHeader` is optional: when present it must
    /// equal the signed body's `event_type`.
    public static func verify(
        body: Data,
        webhookId: String?,
        timestamp: String?,
        signatureHeader: String?,
        keyId: String?,
        eventTypeHeader: String? = nil,
        trustedKeys: [String: Data]? = nil,
        maxSkew: TimeInterval = maxWebhookSkew,
        now: Date = Date()
    ) throws -> QnsiWebhookEvent {
        try verify(
            body: body, webhookId: webhookId, timestamp: timestamp,
            signatureHeader: signatureHeader, keyId: keyId, eventTypeHeader: eventTypeHeader,
            trustedKeys: trustedKeys, maxSkew: maxSkew, now: now, runtime: .running
        )
    }

    static func verify(
        body: Data,
        webhookId: String?,
        timestamp: String?,
        signatureHeader: String?,
        keyId: String?,
        eventTypeHeader: String?,
        trustedKeys: [String: Data]?,
        maxSkew: TimeInterval,
        now: Date,
        runtime: CryptoKitPqcRuntime
    ) throws -> QnsiWebhookEvent {
        // 1. Every required header is present.
        let webhookId = try required(webhookId, Header.webhookId)
        let timestamp = try required(timestamp, Header.timestamp)
        let signatureHeader = try required(signatureHeader, Header.signature)
        let keyId = try required(keyId, Header.signatureKeyId)

        // 2. The key id names a trusted key.
        guard let publicKey = (trustedKeys ?? defaultTrustedKeys)[keyId] else {
            throw QnsiError.webhook(message: "unknown signing key id '\(keyId)'")
        }

        // 3. The signature is ML-DSA-65, valid base64, and exactly 3309 bytes.
        guard signatureHeader.hasPrefix(signaturePrefix) else {
            throw QnsiError.webhook(message: "signature header must start with '\(signaturePrefix)'")
        }
        guard let signature = Data(base64Encoded: String(signatureHeader.dropFirst(signaturePrefix.count))) else {
            throw QnsiError.webhook(message: "signature is not valid base64")
        }
        guard signature.count == signatureByteCount else {
            throw QnsiError.webhook(
                message: "signature must be \(signatureByteCount) bytes, got \(signature.count)"
            )
        }

        // 4. The timestamp parses and is inside the replay window.
        guard let sentAt = parseRfc3339(timestamp) else {
            throw QnsiError.webhook(message: "timestamp header is not RFC 3339 / ISO-8601")
        }
        let age = now.timeIntervalSince(sentAt)
        if age > maxSkew { throw QnsiError.webhook(message: "timestamp is too old") }
        if -age > maxSkew { throw QnsiError.webhook(message: "timestamp is in the future") }

        // 5. The ML-DSA-65 signature verifies against the trusted public key.
        let message = signingMessage(webhookId: webhookId, timestamp: timestamp, body: body)
        guard try mlDsa65Verify(
            publicKey: publicKey, keyId: keyId, message: message, signature: signature, runtime: runtime
        ) else {
            throw QnsiError.webhook(message: "signature mismatch")
        }

        // 6. Only now parse the signed body.
        guard let element = JSONValue.parse(body), let object = element.objectValue else {
            throw QnsiError.webhook(message: "body is not a JSON object")
        }
        guard let eventType = object["event_type"]?.stringValue else {
            throw QnsiError.webhook(message: "body has no string event_type")
        }
        guard let eventId = object["event_id"]?.stringValue else {
            throw QnsiError.webhook(message: "body has no string event_id")
        }
        if let eventTypeHeader, eventTypeHeader != eventType {
            throw QnsiError.webhook(
                message: "\(Header.eventType) '\(eventTypeHeader)' does not match body event_type '\(eventType)'"
            )
        }
        return QnsiWebhookEvent(
            webhookId: webhookId,
            eventId: eventId,
            eventType: eventType,
            occurredAt: object["occurred_at"]?.stringValue,
            tenantId: object["tenant_id"]?.stringValue,
            apiVersion: object["api_version"]?.stringValue,
            payload: object["payload"]?.objectValue ?? [:],
            keyId: keyId
        )
    }

    /// The exact bytes covered by the signature.
    static func signingMessage(webhookId: String, timestamp: String, body: Data) -> Data {
        var message = Data("\(signatureVersion)\n\(webhookId)\n\(timestamp)\n".utf8)
        message.append(body)
        return message
    }

    private static func mlDsa65Verify(
        publicKey: Data, keyId: String, message: Data, signature: Data, runtime: CryptoKitPqcRuntime
    ) throws -> Bool {
        guard runtime.reportsFloor, #available(iOS 26.0, macOS 26.0, watchOS 26.0, tvOS 26.0, *) else {
            throw QnsiError.webhook(
                message: "ML-DSA-65 webhook verification requires iOS 26 / macOS 26 or later (CryptoKit); failing closed"
            )
        }
        guard publicKey.count == publicKeyByteCount,
              let key = try? MLDSA65.PublicKey(rawRepresentation: publicKey)
        else {
            throw QnsiError.webhook(
                message: "trusted key '\(keyId)' is not a \(publicKeyByteCount)-byte ML-DSA-65 public key"
            )
        }
        return key.isValidSignature(signature, for: message, context: Data())
    }

    private static func header(_ name: String, in headers: [String: String]) -> String? {
        let wanted = name.lowercased()
        return headers.first { $0.key.lowercased() == wanted }?.value
    }

    private static func required(_ value: String?, _ name: String) throws -> String {
        guard let value, !value.isEmpty else {
            throw QnsiError.webhook(message: "missing \(name) header")
        }
        return value
    }

    private static func parseRfc3339(_ s: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = withFraction.date(from: s) { return d }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: s)
    }
}
