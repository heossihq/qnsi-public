package com.heossi.qnsi

import com.heossi.qnsi.internal.ActivationLimits
import com.heossi.qnsi.internal.ActivationResponse
import com.heossi.qnsi.internal.Internal
import com.heossi.qnsi.internal.RequestOptions
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.bouncycastle.crypto.generators.MLDSAKeyPairGenerator
import org.bouncycastle.crypto.params.MLDSAKeyGenerationParameters
import org.bouncycastle.crypto.params.MLDSAParameters
import org.bouncycastle.crypto.params.MLDSAPrivateKeyParameters
import org.bouncycastle.crypto.params.MLDSAPublicKeyParameters
import org.bouncycastle.crypto.signers.MLDSASigner
import org.bouncycastle.util.encoders.Base64
import java.security.SecureRandom
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

/**
 * Public data model: every constructor argument is exposed by the property of the same
 * name (a swapped assignment is a silent wire defect), the legacy `copy$default` ABI
 * bridge honours its default mask, and the default-argument overloads of the webhook
 * verifier use the documented defaults.
 */
class PublicModelTest {
    private val meta = buildJsonObject { put("k", "v") }
    private val other = buildJsonObject { put("o", 1) }

    @Test
    fun requestPropertiesMatchConstructorArguments() {
        RegisterModelRequest("m", "1", "p", listOf("c"), meta).run {
            assertEquals(listOf<Any?>("m", "1", "p", listOf("c"), meta), listOf(name, version, provider, capabilities, metadata))
        }
        SubmitWorkloadRequest("m", "training", listOf("r"), "b", "nitro", meta).run {
            assertEquals(listOf<Any?>("m", "training", listOf("r"), "b", "nitro", meta), listOf(modelId, type, inputRefs, outputBucket, enclaveType, metadata))
        }
        InferenceRequest("m", meta, true, other).run {
            assertEquals(listOf<Any?>("m", meta, true, other), listOf(modelId, input, stream, metadata))
        }
        RegisterArtifactRequest("a", "h", "s", "t", meta).run {
            assertEquals(listOf<Any?>("a", "h", "s", "t", meta), listOf(name, hash, storageId, type, metadata))
        }
        CreateRoleRequest("r", listOf("p"), "d").run {
            assertEquals(listOf<Any?>("r", listOf("p"), "d"), listOf(name, permissions, description))
        }
        AssignRoleRequest("r", "s", "sc").run {
            assertEquals(listOf<Any?>("r", "s", "sc"), listOf(roleId, subjectId, scope))
        }
        CheckPermissionRequest("s", "p", "sc").run {
            assertEquals(listOf<Any?>("s", "p", "sc"), listOf(subjectId, permission, scope))
        }
        LogEventRequest("e", meta, listOf("t")).run {
            assertEquals(listOf<Any?>("e", meta, listOf("t")), listOf(eventType, payload, tags))
        }
        IngestMeterRequest("m", 2.5, "at", meta).run {
            assertEquals(listOf<Any?>("m", 2.5, "at", meta), listOf(meterId, quantity, occurredAt, metadata))
        }
        CreateKeyRequest("a", "signing", meta, true, "hsm").run {
            assertEquals(listOf<Any?>("a", "signing", meta, true, "hsm"), listOf(algorithm, purpose, metadata, exportable, custodyEnforcement))
        }
        DynamicSecretConfigRequest("n", "postgresql", "ref", "database", meta, 60, 120, "t").run {
            assertEquals(
                listOf<Any?>("n", "postgresql", "ref", "database", meta, 60, 120, "t"),
                listOf(name, engineType, connectionRef, secretType, roleTemplate, defaultTtlSeconds, maxTtlSeconds, tenantId),
            )
        }
        CreateSecretRequest("n", "cA==", "ml-kem-768", meta).run {
            assertEquals(listOf<Any?>("n", "cA==", "ml-kem-768", meta), listOf(name, payloadB64, algorithm, metadata))
        }
        LoginRequest("e", "p", "t").run {
            assertEquals(listOf("e", "p", "t"), listOf(email, password, tenantId))
        }
        DiscoverAssetsRequest(listOf("t"), listOf("m"), meta).run {
            assertEquals(listOf<Any?>(listOf("t"), listOf("m"), meta), listOf(targets, modes, options))
        }
        CreateIndexRequest("i", 3, "cosine", "hnsw", meta).run {
            assertEquals(listOf<Any?>("i", 3, "cosine", "hnsw", meta), listOf(name, dimensions, metric, algorithm, metadata))
        }
        Vector("v", listOf(1.0), meta).run {
            assertEquals(listOf<Any?>("v", listOf(1.0), meta), listOf(id, values, metadata))
        }
        QueryRequest(listOf(1.0), 2, meta).run {
            assertEquals(listOf<Any?>(listOf(1.0), 2, meta), listOf(vector, topK, filter))
        }
        CreateTenantRequest("n", "s", "free", "p", meta).run {
            assertEquals(listOf<Any?>("n", "s", "free", "p", meta), listOf(name, slug, tier, parentTenantId, metadata))
        }
        val data = byteArrayOf(1)
        PutObjectInput(data, "text/plain", "ml-kem-768", meta).run {
            assertEquals(listOf<Any?>(data, "text/plain", "ml-kem-768", meta), listOf(this.data, contentType, sseAlgorithm, metadata))
        }
        StorageObject(data, meta).run { assertEquals(listOf<Any?>(data, meta), listOf(this.data, descriptor)) }
        RequestOptions("idem", mapOf("q" to "1")).run {
            assertEquals(listOf<Any?>("idem", mapOf("q" to "1")), listOf(idempotencyKey, query))
        }
        RequestOptions().run { assertEquals(listOf<Any?>(null, emptyMap<String, String?>()), listOf(idempotencyKey, query)) }
    }

    @Test
    fun responsePropertiesMatchConstructorArguments() {
        QnsiOperation("id", "svc", "GET", "/m", "/proxy/m", listOf("p"), "d").run {
            assertEquals(listOf<Any?>("id", "svc", "GET", "/m", "/proxy/m", listOf("p"), "d"), listOf(id, service, method, manifestPath, path, pathParameters, description))
        }
        val limits = ActivationLimits(1.0, 2.0, true, false, true, false, true)
        limits.run {
            assertEquals(listOf<Any?>(1.0, 2.0, true, false, true, false, true), listOf(storageGB, apiCalls, enclavesEnabled, aiTrainingEnabled, aiInferenceEnabled, sseEnabled, vaultEnabled))
        }
        ActivationResponse(true, "t", "free", limits, "tok", 60, "at").run {
            assertEquals(listOf<Any?>(true, "t", "free", limits, "tok", 60, "at"), listOf(activated, tenantId, tier, this.limits, activationToken, expiresInSeconds, activatedAt))
        }
        AuthClient.Session("a", null, "t").run { assertEquals(listOf<Any?>("a", null, "t"), listOf(accessToken, refreshToken, tenantId)) }
    }

    @Test
    fun transportKeepsTheKeyAndTrimsTrailingSlashes() {
        val t = Internal("key_test", "https://example.test///", 1_000L)
        assertEquals("key_test", t.apiKey)
        assertEquals("https://example.test", t.baseUrl)
    }

    @Test
    fun legacyCopyDefaultBridgeHonoursItsMask() {
        val source = CreateKeyRequest("ml-dsa-65", "signing", meta, false, "service")
        // Mask bit set: keep the source value; bit clear: take the argument.
        assertEquals(source, CreateKeyRequest.legacyCopyDefault(source, null, null, null, 7, null))
        assertEquals(
            CreateKeyRequest("ml-dsa-87", "kem", other, false, "service"),
            CreateKeyRequest.legacyCopyDefault(source, "ml-dsa-87", "kem", other, 0, null),
        )
        assertEquals(
            CreateKeyRequest("ml-dsa-65", "kem", null, false, "service"),
            CreateKeyRequest.legacyCopyDefault(source, null, "kem", null, 1, null),
        )
        // A cleared bit with a null non-null argument is rejected, never silently defaulted.
        assertFailsWith<IllegalArgumentException> { CreateKeyRequest.legacyCopyDefault(source, null, "kem", null, 0, null) }
        assertFailsWith<IllegalArgumentException> { CreateKeyRequest.legacyCopyDefault(source, "a", null, null, 1, null) }
        assertFailsWith<IllegalArgumentException> { CreateKeyRequest.legacyCopyDefault(source, null, null, null, 4, null) }
    }

    @Test
    fun webhookOverloadsDefaultToTheProductionKeySet() {
        val body = """{"event_id":"e","event_type":"t"}""".toByteArray()
        val sig = "ML-DSA-65=" + "A".repeat(4412)
        // trustedKeys defaults to the production set only: any other key id is unknown.
        for (block in listOf<() -> Unit>(
            { QnsiWebhooks.parse(body, mapOf(QnsiWebhooks.HEADER_WEBHOOK_ID to "w", QnsiWebhooks.HEADER_TIMESTAMP to "2026-12-14T00:00:00Z", QnsiWebhooks.HEADER_SIGNATURE to sig, QnsiWebhooks.HEADER_SIGNATURE_KEY_ID to "other")) },
            { QnsiWebhooks.parse(body, "w", "2026-12-14T00:00:00Z", sig, "other") },
        )) {
            val ex = assertFailsWith<QnsiWebhookException> { block() }
            assertEquals("qnsi: webhook error: unknown signing key id \"other\"", ex.message)
        }
        // With the production key id, the defaults reach the signature checks (an all-zero
        // signature of the right length never verifies), proving the default key set is used.
        val ex = assertFailsWith<QnsiWebhookException> {
            QnsiWebhooks.parse(body, "w", "2026-12-14T00:00:00Z", sig, QnsiWebhooks.PRODUCTION_KEY_ID, nowMs = 1_797_206_400_000L)
        }
        assertEquals("qnsi: webhook error: signature mismatch", ex.message)
        // Default skew window and default clock, trusted key supplied: a delivery signed
        // now with a fresh Bouncy Castle ML-DSA-65 key verifies through both overloads.
        val ts = java.time.Instant.now().toString()
        val generator = MLDSAKeyPairGenerator()
        generator.init(MLDSAKeyGenerationParameters(SecureRandom(), MLDSAParameters.ml_dsa_65))
        val pair = generator.generateKeyPair()
        val signer = MLDSASigner()
        signer.init(true, pair.private as MLDSAPrivateKeyParameters)
        val message = "qnsi-webhook-v1\nw-now\n$ts\n".toByteArray(Charsets.UTF_8) + body
        signer.update(message, 0, message.size)
        val header = "ML-DSA-65=" + Base64.toBase64String(signer.generateSignature())
        val keys = mapOf("fresh" to (pair.public as MLDSAPublicKeyParameters).encoded)
        val headers = mapOf(
            QnsiWebhooks.HEADER_WEBHOOK_ID to "w-now", QnsiWebhooks.HEADER_TIMESTAMP to ts,
            QnsiWebhooks.HEADER_SIGNATURE to header, QnsiWebhooks.HEADER_SIGNATURE_KEY_ID to "fresh",
        )
        val viaHeaders = QnsiWebhooks.parse(body, headers, keys)
        val viaArgs = QnsiWebhooks.parse(body, "w-now", ts, header, "fresh", trustedKeys = keys)
        for (event in listOf(viaHeaders, viaArgs)) {
            assertEquals(listOf("w-now", "e", "t", "fresh"), listOf(event.webhookId, event.eventId, event.eventType, event.keyId))
        }
        // Default trusted keys with an explicit window: still only the production key is trusted.
        assertEquals(
            "qnsi: webhook error: unknown signing key id \"fresh\"",
            assertFailsWith<QnsiWebhookException> { QnsiWebhooks.parse(body, headers, maxSkewMs = 1_000L, nowMs = 0L) }.message,
        )
    }

    @Test
    fun webhookTimestampsAreRfc3339WithSeconds() {
        val body = """{"event_id":"e","event_type":"t"}""".toByteArray()
        val generator = MLDSAKeyPairGenerator()
        generator.init(MLDSAKeyGenerationParameters(SecureRandom(), MLDSAParameters.ml_dsa_65))
        val pair = generator.generateKeyPair()
        val keys = mapOf("k" to (pair.public as MLDSAPublicKeyParameters).encoded)
        fun signed(ts: String): String {
            val signer = MLDSASigner()
            signer.init(true, pair.private as MLDSAPrivateKeyParameters)
            val message = "qnsi-webhook-v1\nw\n$ts\n".toByteArray(Charsets.UTF_8) + body
            signer.update(message, 0, message.size)
            return "ML-DSA-65=" + Base64.toBase64String(signer.generateSignature())
        }
        // 2026-12-13T09:30:00Z as epoch milliseconds.
        val at = 1_797_154_200_000L
        for (ts in listOf("2026-12-13T09:30:00Z", "2026-12-13T09:30:00.000Z", "2026-12-13T17:30:00+08:00", "2026-12-13T09:30:00.123456789Z")) {
            assertEquals("e", QnsiWebhooks.parse(body, "w", ts, signed(ts), "k", trustedKeys = keys, nowMs = at).eventId, ts)
        }
        for (ts in listOf("2026-12-13T09:30Z", "2026-12-13T09:30:00", "2026-12-13 09:30:00Z", "2026-12-13T09:30:00.Z", "2026-12-13T09:30:00+0800")) {
            val ex = assertFailsWith<QnsiWebhookException>(ts) {
                QnsiWebhooks.parse(body, "w", ts, signed(ts), "k", trustedKeys = keys, nowMs = at)
            }
            assertEquals("qnsi: webhook error: timestamp is not RFC 3339", ex.message, ts)
        }
    }

    @Test
    fun createKeyRequestOptionalPolicyFieldsDefaultToNull() {
        assertNull(CreateKeyRequest(algorithm = "a", purpose = "b", custodyEnforcement = "hsm").exportable)
        assertNull(CreateKeyRequest(algorithm = "a", purpose = "b", exportable = true).custodyEnforcement)
        assertNull(CreateKeyRequest(algorithm = "a", purpose = "b", exportable = true).metadata)
    }
}
