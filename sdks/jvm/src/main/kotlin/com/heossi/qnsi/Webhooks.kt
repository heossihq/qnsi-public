package com.heossi.qnsi

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.bouncycastle.crypto.params.MLDSAParameters
import org.bouncycastle.crypto.params.MLDSAPublicKeyParameters
import org.bouncycastle.crypto.signers.MLDSASigner
import org.bouncycastle.util.encoders.Base64
import kotlin.time.Instant

/** A verified, parsed QNSI webhook event. */
public data class QnsiWebhookEvent(
    /** `X-QNSI-Webhook-Id`: the delivery id, the same on every retry. Use it to de-duplicate. */
    public val webhookId: String,
    public val eventId: String,
    public val eventType: String,
    /** `occurred_at` from the body, or an empty string when the body carries none. */
    public val occurredAt: String,
    /** `tenant_id` from the body, or an empty string when the body carries none. */
    public val tenantId: String,
    /** `api_version` from the body, or an empty string when the body carries none. */
    public val apiVersion: String,
    /** `payload` from the body, or an empty object when the body carries none. */
    public val payload: JsonObject,
    /** The id of the key that signed the delivery. */
    public val keyId: String,
)

/**
 * QNSI webhook verification and typed event parsing.
 *
 * Every QNSI webhook delivery is signed with ML-DSA-65 (FIPS 204, pure mode, empty
 * context) by the platform webhook signing key. Receivers verify with the published
 * PUBLIC key, so a receiver holds nothing secret and a leaked receiver configuration
 * cannot forge deliveries. The signed message binds the delivery id and timestamp to
 * the exact body bytes:
 *
 * ```
 * "qnsi-webhook-v1" LF <X-QNSI-Webhook-Id> LF <X-QNSI-Webhook-Timestamp> LF <raw body>
 * ```
 *
 * Always pass the **raw request bytes**; the body is parsed as JSON only after the
 * signature verifies. Verification uses Bouncy Castle's lightweight ML-DSA API
 * directly (no JCA provider registration, no global state), so it runs on Java 8+
 * and on Android.
 */
public object QnsiWebhooks {
    /** Default replay-protection window: 5 minutes. */
    public const val MAX_WEBHOOK_SKEW_MS: Long = 5 * 60 * 1000

    /** The only signature algorithm QNSI webhook deliveries use. */
    public const val SIGNATURE_ALGORITHM: String = "ML-DSA-65"

    /** Header carrying the delivery id. HTTP header names are case-insensitive. */
    public const val HEADER_WEBHOOK_ID: String = "X-QNSI-Webhook-Id"

    /** Header carrying the ISO-8601 UTC signing timestamp. */
    public const val HEADER_TIMESTAMP: String = "X-QNSI-Webhook-Timestamp"

    /** Header carrying the event type. */
    public const val HEADER_EVENT_TYPE: String = "X-QNSI-Event-Type"

    /** Header carrying the id of the signing key. */
    public const val HEADER_SIGNATURE_KEY_ID: String = "X-QNSI-Signature-Key-Id"

    /** Header carrying `ML-DSA-65=<standard base64 signature>`. */
    public const val HEADER_SIGNATURE: String = "X-QNSI-Signature"

    /**
     * Key id of the QNSI production webhook signing key. Its SHA3-256 fingerprint is
     * `13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5`.
     */
    public const val PRODUCTION_KEY_ID: String = "qnsi-webhook-2026-12"

    private const val SIGNATURE_PREFIX = "$SIGNATURE_ALGORITHM="
    private const val MESSAGE_VERSION = "qnsi-webhook-v1"
    private const val PUBLIC_KEY_BYTES = 1952
    private const val SIGNATURE_BYTES = 3309

    private const val PRODUCTION_PUBLIC_KEY_B64: String =
        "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" +
        "VjKakCeyYa0="

    private val BASE64_PATTERN = Regex("^[A-Za-z0-9+/]*={0,2}$")

    private val WEBHOOK_JSON = Json { ignoreUnknownKeys = true }

    /**
     * The default trusted key set: exactly the QNSI production signing key
     * ([PRODUCTION_KEY_ID] to its raw 1952-byte ML-DSA-65 public key). Returns a fresh
     * copy on every call.
     */
    @JvmStatic
    public fun defaultTrustedKeys(): Map<String, ByteArray> =
        mapOf(PRODUCTION_KEY_ID to Base64.decode(PRODUCTION_PUBLIC_KEY_B64))

    /**
     * Verify a delivery from its request headers (names matched case-insensitively) and
     * return the typed event. See the explicit-argument [parse] overload for the rules.
     */
    @JvmStatic
    @JvmOverloads
    public fun parse(
        body: ByteArray,
        headers: Map<String, String>,
        trustedKeys: Map<String, ByteArray>? = null,
        maxSkewMs: Long = MAX_WEBHOOK_SKEW_MS,
        nowMs: Long = System.currentTimeMillis(),
    ): QnsiWebhookEvent = parse(
        body = body,
        webhookId = header(headers, HEADER_WEBHOOK_ID),
        timestamp = header(headers, HEADER_TIMESTAMP),
        signatureHeader = header(headers, HEADER_SIGNATURE),
        keyId = header(headers, HEADER_SIGNATURE_KEY_ID),
        eventTypeHeader = header(headers, HEADER_EVENT_TYPE),
        trustedKeys = trustedKeys,
        maxSkewMs = maxSkewMs,
        nowMs = nowMs,
    )

    /**
     * Verify a QNSI webhook delivery and return the typed event. Fails closed with
     * [QnsiWebhookException] on: a missing id, timestamp, signature or key-id header;
     * a key id that is not trusted; a signature header without the `ML-DSA-65=` prefix,
     * not valid base64, or not 3309 bytes; a timestamp that is not RFC 3339 or is outside
     * [maxSkewMs] of [nowMs]; an ML-DSA-65 signature that does not verify; or a body that
     * is not a JSON object with string `event_type` and `event_id` (and whose `event_type`
     * matches [eventTypeHeader] when that header is present).
     *
     * [trustedKeys] maps key id to raw ML-DSA-65 public key bytes. When given, ONLY those
     * keys are trusted (they are not merged with the default set). When null, the
     * [defaultTrustedKeys] set is used.
     */
    @JvmStatic
    @JvmOverloads
    public fun parse(
        body: ByteArray,
        webhookId: String?,
        timestamp: String?,
        signatureHeader: String?,
        keyId: String?,
        eventTypeHeader: String? = null,
        trustedKeys: Map<String, ByteArray>? = null,
        maxSkewMs: Long = MAX_WEBHOOK_SKEW_MS,
        nowMs: Long = System.currentTimeMillis(),
    ): QnsiWebhookEvent {
        val id = required(webhookId, HEADER_WEBHOOK_ID)
        val ts = required(timestamp, HEADER_TIMESTAMP)
        val sigHeader = required(signatureHeader, HEADER_SIGNATURE)
        val kid = required(keyId, HEADER_SIGNATURE_KEY_ID)

        val keys = trustedKeys ?: defaultTrustedKeys()
        val publicKey = keys[kid] ?: throw QnsiWebhookException("unknown signing key id \"$kid\"")
        if (publicKey.size != PUBLIC_KEY_BYTES) {
            throw QnsiWebhookException("public key must be $PUBLIC_KEY_BYTES bytes")
        }

        if (!sigHeader.startsWith(SIGNATURE_PREFIX)) {
            throw QnsiWebhookException("signature header must start with '$SIGNATURE_PREFIX'")
        }
        val signature = decodeBase64(sigHeader.substring(SIGNATURE_PREFIX.length))
        if (signature.size != SIGNATURE_BYTES) {
            throw QnsiWebhookException("signature must be $SIGNATURE_BYTES bytes")
        }

        val signedAt = parseRfc3339Millis(ts) ?: throw QnsiWebhookException("timestamp is not RFC 3339")
        val delta = nowMs - signedAt
        if (delta > maxSkewMs) throw QnsiWebhookException("timestamp is too old")
        if (-delta > maxSkewMs) throw QnsiWebhookException("timestamp is in the future")

        val prefix = "$MESSAGE_VERSION\n$id\n$ts\n".toByteArray(Charsets.UTF_8)
        val verifier = MLDSASigner()
        verifier.init(false, MLDSAPublicKeyParameters(MLDSAParameters.ml_dsa_65, publicKey))
        verifier.update(prefix, 0, prefix.size)
        verifier.update(body, 0, body.size)
        if (!verifier.verifySignature(signature)) throw QnsiWebhookException("signature mismatch")

        val element = try {
            WEBHOOK_JSON.parseToJsonElement(String(body, Charsets.UTF_8))
        } catch (_: Exception) {
            throw QnsiWebhookException("body is not valid JSON")
        }
        if (element !is JsonObject) throw QnsiWebhookException("body is not a JSON object")

        val eventType = stringField(element, "event_type") ?: throw QnsiWebhookException("missing event_type")
        val eventId = stringField(element, "event_id") ?: throw QnsiWebhookException("missing event_id")
        if (eventTypeHeader != null && eventTypeHeader.isNotEmpty() && eventTypeHeader != eventType) {
            throw QnsiWebhookException("event type header does not match the body")
        }

        return QnsiWebhookEvent(
            webhookId = id,
            eventId = eventId,
            eventType = eventType,
            occurredAt = stringField(element, "occurred_at") ?: "",
            tenantId = stringField(element, "tenant_id") ?: "",
            apiVersion = stringField(element, "api_version") ?: "",
            payload = element["payload"] as? JsonObject ?: JsonObject(emptyMap()),
            keyId = kid,
        )
    }

    private fun header(headers: Map<String, String>, name: String): String? =
        headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value

    private fun required(value: String?, name: String): String {
        if (value.isNullOrEmpty()) throw QnsiWebhookException("missing $name header")
        return value
    }

    /** Strict standard base64 (RFC 4648 section 4, padded), matching the server encoder. */
    private fun decodeBase64(value: String): ByteArray {
        if (value.length % 4 != 0 || !BASE64_PATTERN.matches(value)) {
            throw QnsiWebhookException("signature is not valid base64")
        }
        return Base64.decode(value)
    }

    /** A string-typed JSON field; a JSON string primitive only, never a number or boolean. */
    private fun stringField(obj: JsonObject, name: String): String? {
        val value = obj[name] as? JsonPrimitive ?: return null
        return if (value.isString) value.contentOrNull else null
    }

    /**
     * RFC 3339 date-time (seconds required, `Z` or a numeric offset) to epoch milliseconds.
     * Uses the Kotlin standard library's [Instant] (stable since Kotlin 2.3), not `java.time`,
     * so this verifier also runs on Android API levels below 26.
     */
    private fun parseRfc3339Millis(s: String): Long? =
        try {
            Instant.parse(s).toEpochMilliseconds()
        } catch (_: IllegalArgumentException) {
            null
        }
}
