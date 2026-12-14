package com.heossi.qnsi

import com.heossi.qnsi.internal.ActivationLimits
import com.heossi.qnsi.internal.ActivationResponse
import kotlinx.serialization.KSerializer
import kotlinx.serialization.MissingFieldException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.ByteArrayInputStream
import java.io.InputStream
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/**
 * Wire contract of every public `@Serializable` type. Consumers can serialize these with
 * their own `Json` configuration (they are public types with public serializers), so each
 * one is round-tripped with defaults omitted AND with defaults encoded, with every optional
 * field set and with none set, and decoding without a required field must fail.
 */
class SerializationContractTest {
    private val sparse = Json { encodeDefaults = false; explicitNulls = false }
    private val dense = Json { encodeDefaults = true }

    private val meta: JsonObject = buildJsonObject { put("k", "v") }

    private fun <T> contract(
        serializer: KSerializer<T>,
        full: T,
        minimal: T,
        requiredFields: List<String>,
    ) {
        val name = serializer.descriptor.serialName
        val allFields = (0 until serializer.descriptor.elementsCount).map { serializer.descriptor.getElementName(it) }
        for (value in listOf(full, minimal)) {
            for (json in listOf(sparse, dense)) {
                assertEquals(value, json.decodeFromString(serializer, json.encodeToString(serializer, value)), name)
            }
        }
        // Defaults omitted: the minimal value carries exactly the required fields.
        val minimalKeys = (sparse.parseToJsonElement(sparse.encodeToString(serializer, minimal)) as JsonObject).keys
        assertEquals(requiredFields.toSet(), minimalKeys, name)
        // Every field is written when set (or when defaults are encoded).
        val fullKeys = (sparse.parseToJsonElement(sparse.encodeToString(serializer, full)) as JsonObject).keys
        assertEquals(allFields.toSet(), fullKeys, name)
        val denseKeys = (dense.parseToJsonElement(dense.encodeToString(serializer, minimal)) as JsonObject).keys
        assertEquals(allFields.toSet(), denseKeys, name)
        if (requiredFields.isNotEmpty()) {
            val ex = assertFailsWith<MissingFieldException>(name) { sparse.decodeFromString(serializer, "{}") }
            assertEquals(requiredFields.toSet(), ex.missingFields.toSet(), name)
        } else {
            assertEquals(minimal, sparse.decodeFromString(serializer, "{}"), name)
        }
    }

    @Test
    fun requestTypes() {
        contract(RegisterModelRequest.serializer(), RegisterModelRequest("m", "1", "p", listOf("c"), meta), RegisterModelRequest("m", "1", "p"), listOf("name", "version", "provider"))
        contract(SubmitWorkloadRequest.serializer(), SubmitWorkloadRequest("m", "training", listOf("r"), "b", "nitro", meta), SubmitWorkloadRequest("m", "training"), listOf("modelId", "type"))
        contract(InferenceRequest.serializer(), InferenceRequest("m", meta, true, meta), InferenceRequest("m", meta), listOf("modelId", "input"))
        contract(RegisterArtifactRequest.serializer(), RegisterArtifactRequest("a", "h", "s", "t", meta), RegisterArtifactRequest("a", "h", "s"), listOf("name", "hash", "storageId"))
        contract(CreateRoleRequest.serializer(), CreateRoleRequest("r", listOf("p"), "d"), CreateRoleRequest("r", listOf("p")), listOf("name", "permissions"))
        contract(AssignRoleRequest.serializer(), AssignRoleRequest("r", "s", "sc"), AssignRoleRequest("r", "s"), listOf("roleId", "subjectId"))
        contract(CheckPermissionRequest.serializer(), CheckPermissionRequest("s", "p", "sc"), CheckPermissionRequest("s", "p"), listOf("subjectId", "permission"))
        contract(LogEventRequest.serializer(), LogEventRequest("e", meta, listOf("t")), LogEventRequest("e", meta), listOf("eventType", "payload"))
        contract(IngestMeterRequest.serializer(), IngestMeterRequest("m", 2.0, "2026-12-14T00:00:00Z", meta), IngestMeterRequest("m", 2.0), listOf("meterId", "quantity"))
        contract(CreateKeyRequest.serializer(), CreateKeyRequest("a", "signing", meta, true, "hsm"), CreateKeyRequest("a", "signing"), listOf("algorithm", "purpose"))
        contract(
            DynamicSecretConfigRequest.serializer(),
            DynamicSecretConfigRequest("n", "postgresql", "ref", "database", meta, 60, 120, "t"),
            DynamicSecretConfigRequest("n", "postgresql", "ref"),
            listOf("name", "engineType", "connectionRef"),
        )
        contract(CreateSecretRequest.serializer(), CreateSecretRequest("n", "cA==", "ml-kem-768", meta), CreateSecretRequest("n", "cA=="), listOf("name", "payloadB64"))
        contract(LoginRequest.serializer(), LoginRequest("e", "p", "t"), LoginRequest("e2", "p2", "t2"), listOf("email", "password", "tenantId"))
        contract(DiscoverAssetsRequest.serializer(), DiscoverAssetsRequest(listOf("t"), listOf("m"), meta), DiscoverAssetsRequest(), emptyList())
        contract(CreateIndexRequest.serializer(), CreateIndexRequest("i", 3, "cosine", "hnsw", meta), CreateIndexRequest("i", 3), listOf("name", "dimensions"))
        contract(Vector.serializer(), Vector("v", listOf(1.0), meta), Vector("v", listOf(1.0)), listOf("id", "values"))
        contract(QueryRequest.serializer(), QueryRequest(listOf(1.0), 2, meta), QueryRequest(listOf(1.0), 2), listOf("vector", "topK"))
        contract(CreateTenantRequest.serializer(), CreateTenantRequest("n", "s", "free", "p", meta), CreateTenantRequest("n"), listOf("name"))
    }

    @Test
    fun responseTypes() {
        contract(
            QnsiOperation.serializer(),
            QnsiOperation("kms.get", "kms", "GET", "/keys/:id", "/proxy/kms/v1/keys/:id", listOf("id"), "Get a key"),
            QnsiOperation("x", "s", "POST", "/a", "/proxy/a", emptyList(), ""),
            listOf("id", "service", "method", "manifestPath", "path", "pathParameters", "description"),
        )
        contract(
            ActivationLimits.serializer(),
            ActivationLimits(10.0, 50_000.0, true, true, true, true, true),
            ActivationLimits(),
            emptyList(),
        )
        contract(
            ActivationResponse.serializer(),
            ActivationResponse(true, "t", "free", ActivationLimits(1.0), "tok", 60, "2026-12-14T00:00:00Z"),
            ActivationResponse(),
            emptyList(),
        )
    }

    @Test
    fun bundledCatalogLoadsAndMissingOrCorruptCatalogsFailClosed() {
        val operations = SurfaceClient.operations()
        // README.md states these counts ("947 manifest declarations across 15 services").
        assertEquals(947, operations.size)
        assertEquals(15, operations.map { it.service }.toSet().size)
        assertEquals(operations.size, operations.map { it.id }.toSet().size)
        assertTrue(operations.all { it.path.startsWith("/") && it.method in setOf("GET", "POST", "PUT", "PATCH", "DELETE") })

        val missing = assertFailsWith<QnsiApiException> { SurfaceClient.decodeCatalog(null) }
        assertEquals("qnsi: api error 0: Missing bundled operation catalog", missing.message)

        var closed = false
        val corrupt: InputStream = object : ByteArrayInputStream("[{\"id\":".toByteArray()) {
            override fun close() {
                closed = true
                super.close()
            }
        }
        assertFailsWith<IllegalArgumentException> { SurfaceClient.decodeCatalog(corrupt) }
        assertTrue(closed, "the catalog stream is closed when decoding fails")
    }
}
