package com.heossi.qnsi

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.bouncycastle.crypto.digests.SHA3Digest
import org.bouncycastle.crypto.generators.MLDSAKeyPairGenerator
import org.bouncycastle.crypto.params.MLDSAKeyGenerationParameters
import org.bouncycastle.crypto.params.MLDSAParameters
import org.bouncycastle.crypto.params.MLDSAPrivateKeyParameters
import org.bouncycastle.crypto.params.MLDSAPublicKeyParameters
import org.bouncycastle.crypto.signers.MLDSASigner
import org.bouncycastle.util.encoders.Base64
import org.bouncycastle.util.encoders.Hex
import java.security.SecureRandom
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/**
 * ML-DSA-65 webhook verification against the shared QNSI test vector
 * (src/test/resources/webhook-test-vector.json: a fixed-seed TEST key, not the production
 * key) using Bouncy Castle's own ML-DSA implementation. Cases that need a validly signed
 * body the vector does not contain are signed here with a fresh BC ML-DSA-65 key pair.
 */
class WebhooksTest {
    private val vector: JsonObject = run {
        val text = WebhooksTest::class.java.getResourceAsStream("/webhook-test-vector.json")!!
            .use { String(it.readBytes(), Charsets.UTF_8) }
        Json.parseToJsonElement(text) as JsonObject
    }

    private fun field(name: String): String = vector[name]!!.jsonPrimitive.content

    private val keyId = field("keyId")
    private val publicKey: ByteArray = Base64.decode(field("publicKey"))
    private val webhookId = field("webhookId")
    private val timestamp = field("timestamp")
    private val eventType = field("eventType")
    private val signatureHeader = field("signatureHeader")
    private val body: ByteArray = Base64.decode(field("bodyBase64"))
    private val nowMs: Long = Instant.parse(timestamp).toEpochMilli()
    private val vectorKeys: Map<String, ByteArray> = mapOf(keyId to publicKey)

    private fun parseVector(
        body: ByteArray = this.body,
        webhookId: String? = this.webhookId,
        timestamp: String? = this.timestamp,
        signatureHeader: String? = this.signatureHeader,
        keyId: String? = this.keyId,
        eventTypeHeader: String? = this.eventType,
        trustedKeys: Map<String, ByteArray>? = vectorKeys,
        nowMs: Long = this.nowMs,
    ): QnsiWebhookEvent = QnsiWebhooks.parse(
        body = body,
        webhookId = webhookId,
        timestamp = timestamp,
        signatureHeader = signatureHeader,
        keyId = keyId,
        eventTypeHeader = eventTypeHeader,
        trustedKeys = trustedKeys,
        nowMs = nowMs,
    )

    private fun assertRejected(reason: String, block: () -> Unit) {
        val ex = assertFailsWith<QnsiWebhookException> { block() }
        assertTrue(ex.message!!.contains(reason), "expected '$reason' in '${ex.message}'")
    }

    private fun sha3_256Hex(data: ByteArray): String {
        val digest = SHA3Digest(256)
        digest.update(data, 0, data.size)
        val out = ByteArray(32)
        digest.doFinal(out, 0)
        return Hex.toHexString(out)
    }

    /** Signs [body] with a fresh BC ML-DSA-65 key; returns (trusted keys, signature header). */
    private fun signFresh(body: ByteArray, id: String = webhookId, ts: String = timestamp): Pair<Map<String, ByteArray>, String> {
        val generator = MLDSAKeyPairGenerator()
        generator.init(MLDSAKeyGenerationParameters(SecureRandom(), MLDSAParameters.ml_dsa_65))
        val pair = generator.generateKeyPair()
        val signer = MLDSASigner()
        signer.init(true, pair.private as MLDSAPrivateKeyParameters)
        val message = "qnsi-webhook-v1\n$id\n$ts\n".toByteArray(Charsets.UTF_8) + body
        signer.update(message, 0, message.size)
        val signature = signer.generateSignature()
        val keys = mapOf("fresh-test-key" to (pair.public as MLDSAPublicKeyParameters).encoded)
        return keys to "ML-DSA-65=" + Base64.toBase64String(signature)
    }

    @Test
    fun fixtureIsTheDocumentedTestKey() {
        assertEquals("ML-DSA-65", field("algorithm"))
        assertEquals(1952, publicKey.size)
        assertEquals(field("publicKeySha3_256"), sha3_256Hex(publicKey))
    }

    @Test
    fun validVectorVerifiesAndParses() {
        val event = parseVector()
        val json = Json.parseToJsonElement(String(body, Charsets.UTF_8)) as JsonObject
        assertEquals(webhookId, event.webhookId)
        assertEquals(eventType, event.eventType)
        assertEquals(json["event_id"]!!.jsonPrimitive.content, event.eventId)
        assertEquals(json["occurred_at"]!!.jsonPrimitive.content, event.occurredAt)
        assertEquals(json["tenant_id"]!!.jsonPrimitive.content, event.tenantId)
        assertEquals("2026-12-13", event.apiVersion)
        assertEquals(json["payload"], event.payload)
        assertEquals(keyId, event.keyId)
    }

    @Test
    fun validVectorVerifiesFromCaseInsensitiveHeaderMap() {
        val headers = mapOf(
            "x-qnsi-webhook-id" to webhookId,
            "X-QNSI-WEBHOOK-TIMESTAMP" to timestamp,
            "X-Qnsi-Event-Type" to eventType,
            "x-qnsi-signature-key-id" to keyId,
            "X-QNSI-Signature" to signatureHeader,
            "content-type" to "application/json",
        )
        val event = QnsiWebhooks.parse(body, headers, vectorKeys, QnsiWebhooks.MAX_WEBHOOK_SKEW_MS, nowMs)
        assertEquals(webhookId, event.webhookId)
        assertEquals(eventType, event.eventType)
    }

    @Test
    fun eventTypeHeaderIsOptional() {
        assertEquals(eventType, parseVector(eventTypeHeader = null).eventType)
        assertEquals(eventType, parseVector(eventTypeHeader = "").eventType)
    }

    @Test
    fun flippedBodyByteFails() {
        val tampered = body.copyOf()
        tampered[tampered.size / 2] = (tampered[tampered.size / 2].toInt() xor 0x01).toByte()
        assertRejected("signature mismatch") { parseVector(body = tampered) }
    }

    @Test
    fun flippedSignatureByteFails() {
        val sig = Base64.decode(signatureHeader.removePrefix("ML-DSA-65="))
        sig[100] = (sig[100].toInt() xor 0x01).toByte()
        assertRejected("signature mismatch") {
            parseVector(signatureHeader = "ML-DSA-65=" + Base64.toBase64String(sig))
        }
    }

    @Test
    fun changedWebhookIdOrTimestampFails() {
        assertRejected("signature mismatch") { parseVector(webhookId = webhookId + "x") }
        assertRejected("signature mismatch") {
            parseVector(timestamp = "2026-12-13T09:30:00.001Z")
        }
    }

    @Test
    fun wrongKeyIdFails() {
        assertRejected("unknown signing key id") { parseVector(keyId = "qnsi-webhook-unknown") }
    }

    @Test
    fun callerKeyMapReplacesTheDefaultSet() {
        // The production key id is NOT trusted when the caller supplies its own map.
        assertRejected("unknown signing key id") { parseVector(keyId = QnsiWebhooks.PRODUCTION_KEY_ID) }
    }

    @Test
    fun wrongLengthTrustedKeyFails() {
        assertRejected("public key must be 1952 bytes") {
            parseVector(trustedKeys = mapOf(keyId to publicKey.copyOf(1951)))
        }
    }

    @Test
    fun headerWithoutPrefixFails() {
        assertRejected("must start with 'ML-DSA-65='") {
            parseVector(signatureHeader = signatureHeader.removePrefix("ML-DSA-65="))
        }
        assertRejected("must start with 'ML-DSA-65='") {
            parseVector(signatureHeader = "sha256=" + signatureHeader.removePrefix("ML-DSA-65="))
        }
    }

    @Test
    fun wrongLengthSignatureFails() {
        val sig = Base64.decode(signatureHeader.removePrefix("ML-DSA-65="))
        assertRejected("signature must be 3309 bytes") {
            parseVector(signatureHeader = "ML-DSA-65=" + Base64.toBase64String(sig.copyOf(3308)))
        }
        assertRejected("signature must be 3309 bytes") {
            parseVector(signatureHeader = "ML-DSA-65=" + Base64.toBase64String(sig + byteArrayOf(0)))
        }
    }

    @Test
    fun nonBase64SignatureFails() {
        assertRejected("signature is not valid base64") { parseVector(signatureHeader = "ML-DSA-65=abc") }
        assertRejected("signature is not valid base64") { parseVector(signatureHeader = "ML-DSA-65=ab!=") }
    }

    @Test
    fun missingEachRequiredHeaderFails() {
        assertRejected("missing X-QNSI-Webhook-Id header") { parseVector(webhookId = null) }
        assertRejected("missing X-QNSI-Webhook-Timestamp header") { parseVector(timestamp = null) }
        assertRejected("missing X-QNSI-Signature header") { parseVector(signatureHeader = null) }
        assertRejected("missing X-QNSI-Signature-Key-Id header") { parseVector(keyId = null) }
        assertRejected("missing X-QNSI-Webhook-Id header") { parseVector(webhookId = "") }
        // Header-map overload: the first absent required header is reported.
        assertRejected("missing X-QNSI-Webhook-Timestamp header") {
            QnsiWebhooks.parse(body, mapOf("X-QNSI-Webhook-Id" to webhookId), vectorKeys)
        }
    }

    @Test
    fun skewWindowIsEnforced() {
        val window = QnsiWebhooks.MAX_WEBHOOK_SKEW_MS
        assertEquals(webhookId, parseVector(nowMs = nowMs + window).webhookId)
        assertEquals(webhookId, parseVector(nowMs = nowMs - window).webhookId)
        assertRejected("timestamp is too old") { parseVector(nowMs = nowMs + window + 1) }
        assertRejected("timestamp is in the future") { parseVector(nowMs = nowMs - window - 1) }
    }

    @Test
    fun defaultNowRejectsTheHistoricVector() {
        // With the real clock the vector's 2026-12-13T09:30Z timestamp is outside the window.
        assertRejected("timestamp is") {
            QnsiWebhooks.parse(body, webhookId, timestamp, signatureHeader, keyId, eventType, vectorKeys)
        }
    }

    @Test
    fun nonRfc3339TimestampFails() {
        assertRejected("timestamp is not RFC 3339") { parseVector(timestamp = "13/12/2026 09:30") }
    }

    @Test
    fun offsetTimestampIsAccepted() {
        val ts = "2026-12-13T17:30:00+08:00"
        val (keys, sig) = signFresh(body, ts = ts)
        val event = parseVector(timestamp = ts, signatureHeader = sig, keyId = "fresh-test-key", trustedKeys = keys)
        assertEquals(eventType, event.eventType)
    }

    @Test
    fun eventTypeHeaderMismatchFails() {
        assertRejected("event type header does not match the body") {
            parseVector(eventTypeHeader = "security.other.v1")
        }
    }

    private fun parseFresh(body: String): QnsiWebhookEvent {
        val bytes = body.toByteArray(Charsets.UTF_8)
        val (keys, sig) = signFresh(bytes)
        return parseVector(
            body = bytes,
            signatureHeader = sig,
            keyId = "fresh-test-key",
            eventTypeHeader = null,
            trustedKeys = keys,
        )
    }

    @Test
    fun nonObjectJsonFails() {
        assertRejected("body is not a JSON object") { parseFresh("""["event_type","event_id"]""") }
        assertRejected("body is not a JSON object") { parseFresh("\"x\"") }
    }

    @Test
    fun invalidJsonFails() {
        assertRejected("body is not valid JSON") { parseFresh("{not json") }
    }

    @Test
    fun missingOrNonStringIdentifiersFail() {
        assertRejected("missing event_type") { parseFresh("""{"event_id":"e1"}""") }
        assertRejected("missing event_type") { parseFresh("""{"event_type":7,"event_id":"e1"}""") }
        assertRejected("missing event_id") { parseFresh("""{"event_type":"t"}""") }
        assertRejected("missing event_id") { parseFresh("""{"event_type":"t","event_id":{"a":1}}""") }
    }

    @Test
    fun absentOptionalFieldsDefault() {
        val event = parseFresh("""{"event_type":"t","event_id":"e1","payload":[1]}""")
        assertEquals("t", event.eventType)
        assertEquals("e1", event.eventId)
        assertEquals("", event.occurredAt)
        assertEquals("", event.tenantId)
        assertEquals("", event.apiVersion)
        assertEquals(JsonObject(emptyMap()), event.payload)
        assertEquals("fresh-test-key", event.keyId)
    }

    @Test
    fun defaultKeySetIsExactlyThePinnedProductionKey() {
        val keys = QnsiWebhooks.defaultTrustedKeys()
        assertEquals(setOf("qnsi-webhook-2026-12"), keys.keys)
        assertEquals(QnsiWebhooks.PRODUCTION_KEY_ID, keys.keys.single())
        val prod = keys.getValue("qnsi-webhook-2026-12")
        assertEquals(1952, prod.size)
        assertEquals("13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5", sha3_256Hex(prod))
    }

    @Test
    fun defaultKeySetIsACopy() {
        QnsiWebhooks.defaultTrustedKeys().getValue(QnsiWebhooks.PRODUCTION_KEY_ID)[0] = 0
        val prod = QnsiWebhooks.defaultTrustedKeys().getValue(QnsiWebhooks.PRODUCTION_KEY_ID)
        assertEquals("13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5", sha3_256Hex(prod))
    }

    @Test
    fun productionKeyDoesNotVerifyTheTestVector() {
        val prod = QnsiWebhooks.defaultTrustedKeys().getValue(QnsiWebhooks.PRODUCTION_KEY_ID)
        assertRejected("signature mismatch") { parseVector(trustedKeys = mapOf(keyId to prod)) }
        // Default key set (null map): the test key id is not trusted at all.
        assertRejected("unknown signing key id") { parseVector(trustedKeys = null) }
        // Default key set with the production key id: the test signature does not verify.
        assertRejected("signature mismatch") {
            parseVector(keyId = QnsiWebhooks.PRODUCTION_KEY_ID, trustedKeys = null)
        }
    }
}
