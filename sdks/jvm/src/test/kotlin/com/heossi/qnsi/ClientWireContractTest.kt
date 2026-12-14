package com.heossi.qnsi

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Exact wire contract of every service sub-client method against a local HTTP server:
 * HTTP method, path, query string, authorization / user-agent / idempotency headers and
 * the exact JSON body (including the activated tenantId the transport injects).
 */
class ClientWireContractTest {
    private lateinit var server: MockWebServer
    private lateinit var client: QnsiClient

    private val tenant = "11111111-1111-1111-1111-111111111111"
    private val tq = "tenantId=$tenant"
    private val tenantField = "\"tenantId\":\"$tenant\""

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
        client = QnsiClient("key_test", server.url("/").toString().trimEnd('/'))
        server.enqueue(
            MockResponse().setBody(
                """{"activated":true,"tenantId":"$tenant","tier":"free","limits":{},""" +
                    """"activationToken":"tok","expiresInSeconds":3600,"activatedAt":"2026-12-14T00:00:00Z"}""",
            ),
        )
        client.ensureActivated()
        assertEquals("/billing/v1/sdk/activate", server.takeRequest().path)
    }

    @AfterTest
    fun tearDown() {
        server.shutdown()
    }

    /** Runs [call] against one queued response and returns its result plus the recorded request. */
    private fun <T> exchange(responseBody: String = """{"ok":true}""", status: Int = 200, call: () -> T): Pair<T, RecordedRequest> {
        server.enqueue(MockResponse().setResponseCode(status).setBody(responseBody))
        val result = call()
        return result to server.takeRequest()
    }

    private fun assertRequest(
        req: RecordedRequest,
        method: String,
        pathAndQuery: String,
        body: String?,
        idempotencyKey: String? = null,
    ) {
        assertEquals(method, req.method)
        assertEquals(pathAndQuery, req.path)
        assertEquals("Bearer key_test", req.getHeader("authorization"))
        assertEquals("application/json", req.getHeader("accept"))
        assertEquals("qnsi-jvm/0.5.0", req.getHeader("user-agent"))
        assertEquals(idempotencyKey, req.getHeader("idempotency-key"))
        val sent = req.body.readUtf8()
        if (body == null) {
            assertEquals("", sent)
            assertNull(req.getHeader("content-type"))
        } else {
            assertEquals(body, sent)
            assertEquals("application/json; charset=utf-8", req.getHeader("content-type"))
        }
    }

    private fun withTenant(json: String): String = json.dropLast(1) + (if (json == "{}") "" else ",") + tenantField + "}"

    private val meta = buildJsonObject { put("owner", "team") }

    @Test
    fun accessClient() {
        val access = client.access
        val full = CreateRoleRequest("auditor", listOf("audit:read"), "read only")
        var (resp, req) = exchange { access.createRole(full, "idem-1") }
        assertEquals("true", resp["ok"]!!.jsonPrimitive.content)
        assertRequest(req, "POST", "/proxy/access/v1/roles?$tq",
            withTenant("""{"name":"auditor","permissions":["audit:read"],"description":"read only"}"""), "idem-1")
        req = exchange { access.createRole(CreateRoleRequest("r", emptyList())) }.second
        assertRequest(req, "POST", "/proxy/access/v1/roles?$tq", withTenant("""{"name":"r","permissions":[]}"""))

        assertRequest(exchange { access.getRole("role-1") }.second, "GET", "/proxy/access/v1/roles/role-1?$tq", null)
        assertRequest(exchange { access.listRoles() }.second, "GET", "/proxy/access/v1/roles?$tq", null)
        assertRequest(exchange { access.listRoles(mapOf("limit" to "2", "skip" to null)) }.second,
            "GET", "/proxy/access/v1/roles?limit=2&$tq", null)

        val (deleted, delReq) = exchange("", 204) { access.deleteRole("role-1") }
        assertEquals(Unit, deleted)
        assertRequest(delReq, "DELETE", "/proxy/access/v1/roles/role-1?$tq", null)

        req = exchange { access.assignRole(AssignRoleRequest("role-1", "user-1", "kms"), "idem-2") }.second
        assertRequest(req, "POST", "/proxy/access/v1/role-assignments?$tq",
            withTenant("""{"roleId":"role-1","subjectId":"user-1","scope":"kms"}"""), "idem-2")
        req = exchange { access.assignRole(AssignRoleRequest("role-1", "user-1")) }.second
        assertRequest(req, "POST", "/proxy/access/v1/role-assignments?$tq",
            withTenant("""{"roleId":"role-1","subjectId":"user-1"}"""))

        assertRequest(exchange("", 204) { access.revokeRoleAssignment("as-1") }.second,
            "DELETE", "/proxy/access/v1/role-assignments/as-1?$tq", null)

        val (check, checkReq) = exchange("""{"allowed":true}""") {
            access.checkPermission(CheckPermissionRequest("user-1", "kms:sign"))
        }
        assertEquals("true", check["allowed"]!!.jsonPrimitive.content)
        assertRequest(checkReq, "POST", "/proxy/access/v1/check?$tq",
            withTenant("""{"subjectId":"user-1","permission":"kms:sign"}"""))
    }

    @Test
    fun aiClient() {
        val ai = client.ai
        var req = exchange {
            ai.registerModel(RegisterModelRequest("m", "1", "hf", listOf("chat"), meta), "i1")
        }.second
        assertRequest(req, "POST", "/proxy/ai/v1/models?$tq",
            withTenant("""{"name":"m","version":"1","provider":"hf","capabilities":["chat"],"metadata":{"owner":"team"}}"""), "i1")
        req = exchange { ai.registerModel(RegisterModelRequest("m", "1", "hf")) }.second
        assertRequest(req, "POST", "/proxy/ai/v1/models?$tq", withTenant("""{"name":"m","version":"1","provider":"hf"}"""))

        assertRequest(exchange { ai.listModels() }.second, "GET", "/proxy/ai/v1/models?$tq", null)
        assertRequest(exchange { ai.listModels(mapOf("status" to "active")) }.second, "GET", "/proxy/ai/v1/models?status=active&$tq", null)
        assertRequest(exchange { ai.getModel("m-1") }.second, "GET", "/proxy/ai/v1/models/m-1?$tq", null)

        assertRequest(exchange { ai.updateModel("m-1", meta, "i2") }.second, "PATCH", "/proxy/ai/v1/models/m-1?$tq",
            withTenant("""{"owner":"team"}"""), "i2")
        assertRequest(exchange { ai.updateModel("m-1", meta) }.second, "PATCH", "/proxy/ai/v1/models/m-1?$tq",
            withTenant("""{"owner":"team"}"""))

        // POST without a body still sends an (empty) request body; no tenantId can be injected into it.
        assertRequest(exchange { ai.activateModel("m-1", "i3") }.second, "POST", "/proxy/ai/v1/models/m-1/activate?$tq", null, "i3")
        assertRequest(exchange { ai.activateModel("m-1") }.second, "POST", "/proxy/ai/v1/models/m-1/activate?$tq", null)

        assertRequest(exchange { ai.deployModel(meta, "i4") }.second, "POST", "/proxy/ai/v1/models/deploy?$tq",
            withTenant("""{"owner":"team"}"""), "i4")
        assertRequest(exchange { ai.deployModel(meta) }.second, "POST", "/proxy/ai/v1/models/deploy?$tq",
            withTenant("""{"owner":"team"}"""))

        req = exchange {
            ai.submitWorkload(SubmitWorkloadRequest("m-1", "training", listOf("s3://in"), "out", "nitro", meta), "i5")
        }.second
        assertRequest(req, "POST", "/proxy/ai/v1/workloads?$tq",
            withTenant("""{"modelId":"m-1","type":"training","inputRefs":["s3://in"],"outputBucket":"out","enclaveType":"nitro","metadata":{"owner":"team"}}"""), "i5")
        req = exchange { ai.submitWorkload(SubmitWorkloadRequest("m-1", "fine-tune")) }.second
        assertRequest(req, "POST", "/proxy/ai/v1/workloads?$tq", withTenant("""{"modelId":"m-1","type":"fine-tune"}"""))

        assertRequest(exchange { ai.getWorkload("w-1") }.second, "GET", "/proxy/ai/v1/workloads/w-1?$tq", null)
        assertRequest(exchange { ai.listWorkloads() }.second, "GET", "/proxy/ai/v1/workloads?$tq", null)
        assertRequest(exchange { ai.listWorkloads(mapOf("state" to "running")) }.second, "GET", "/proxy/ai/v1/workloads?state=running&$tq", null)
        assertRequest(exchange { ai.cancelWorkload("w-1", "i6") }.second, "POST", "/proxy/ai/v1/workloads/w-1/cancel?$tq", null, "i6")
        assertRequest(exchange { ai.cancelWorkload("w-1") }.second, "POST", "/proxy/ai/v1/workloads/w-1/cancel?$tq", null)

        req = exchange { ai.invokeInference(InferenceRequest("m-1", meta, true, meta), "i7") }.second
        assertRequest(req, "POST", "/proxy/ai/v1/inference?$tq",
            withTenant("""{"modelId":"m-1","input":{"owner":"team"},"stream":true,"metadata":{"owner":"team"}}"""), "i7")
        req = exchange { ai.invokeInference(InferenceRequest("m-1", meta)) }.second
        assertRequest(req, "POST", "/proxy/ai/v1/inference?$tq", withTenant("""{"modelId":"m-1","input":{"owner":"team"}}"""))

        req = exchange { ai.registerArtifact(RegisterArtifactRequest("a", "sha3:ab", "obj-1", "weights", meta), "i8") }.second
        assertRequest(req, "POST", "/proxy/ai/v1/artifacts?$tq",
            withTenant("""{"name":"a","hash":"sha3:ab","storageId":"obj-1","type":"weights","metadata":{"owner":"team"}}"""), "i8")
        req = exchange { ai.registerArtifact(RegisterArtifactRequest("a", "sha3:ab", "obj-1")) }.second
        assertRequest(req, "POST", "/proxy/ai/v1/artifacts?$tq", withTenant("""{"name":"a","hash":"sha3:ab","storageId":"obj-1"}"""))
    }

    @Test
    fun auditClient() {
        val audit = client.audit
        val event = LogEventRequest("login", meta, listOf("auth"))
        assertRequest(exchange { audit.logEvent(event, "i1") }.second, "POST", "/proxy/audit/v1/events?$tq",
            withTenant("""{"eventType":"login","payload":{"owner":"team"},"tags":["auth"]}"""), "i1")
        assertRequest(exchange { audit.logEvent(LogEventRequest("login", meta)) }.second, "POST", "/proxy/audit/v1/events?$tq",
            withTenant("""{"eventType":"login","payload":{"owner":"team"}}"""))

        val batch = """{"events":[{"eventType":"login","payload":{"owner":"team"},"tags":["auth"]},{"eventType":"x","payload":{}}]}"""
        assertRequest(exchange { audit.ingestEvents(listOf(event, LogEventRequest("x", JsonObject(emptyMap()))), "i2") }.second,
            "POST", "/proxy/audit/v1/events/batch?$tq", withTenant(batch), "i2")
        assertRequest(exchange { audit.ingestEvents(emptyList()) }.second,
            "POST", "/proxy/audit/v1/events/batch?$tq", withTenant("""{"events":[]}"""))

        assertRequest(exchange { audit.listEvents() }.second, "GET", "/proxy/audit/v1/events?$tq", null)
        assertRequest(exchange { audit.listEvents(mapOf("type" to "login")) }.second, "GET", "/proxy/audit/v1/events?type=login&$tq", null)
    }

    @Test
    fun billingClient() {
        val billing = client.billing
        assertRequest(exchange { billing.getEntitlements() }.second, "GET", "/proxy/billing/v1/entitlements?$tq", null)

        val meter = IngestMeterRequest("api_calls", 2.5, "2026-12-14T00:00:00Z", meta)
        assertRequest(exchange { billing.ingestMeter(meter, "i1") }.second, "POST", "/proxy/billing/v1/meters?$tq",
            withTenant("""{"meterId":"api_calls","quantity":2.5,"occurredAt":"2026-12-14T00:00:00Z","metadata":{"owner":"team"}}"""), "i1")
        assertRequest(exchange { billing.ingestMeter(IngestMeterRequest("api_calls", 1.0)) }.second, "POST", "/proxy/billing/v1/meters?$tq",
            withTenant("""{"meterId":"api_calls","quantity":1.0}"""))

        assertRequest(exchange { billing.ingestMeters(listOf(IngestMeterRequest("a", 1.0), IngestMeterRequest("b", 3.0)), "i2") }.second,
            "POST", "/proxy/billing/v1/meters/batch?$tq",
            withTenant("""{"meters":[{"meterId":"a","quantity":1.0},{"meterId":"b","quantity":3.0}]}"""), "i2")
        assertRequest(exchange { billing.ingestMeters(emptyList()) }.second, "POST", "/proxy/billing/v1/meters/batch?$tq",
            withTenant("""{"meters":[]}"""))

        assertRequest(exchange { billing.listInvoices() }.second, "GET", "/proxy/billing/v1/invoices?$tq", null)
        assertRequest(exchange { billing.listInvoices(mapOf("status" to "paid")) }.second, "GET", "/proxy/billing/v1/invoices?status=paid&$tq", null)
        assertRequest(exchange { billing.getInvoice("inv-1") }.second, "GET", "/proxy/billing/v1/invoices/inv-1?$tq", null)
        assertRequest(exchange { billing.getCreditBalance(tenant) }.second, "GET", "/proxy/billing/v1/credits/balance/$tenant?$tq", null)
    }

    @Test
    fun cryptoInventoryClient() {
        val inv = client.cryptoInventory
        assertRequest(exchange { inv.listAssets() }.second, "GET", "/proxy/crypto/v1/assets?$tq", null)
        assertRequest(exchange { inv.listAssets(mapOf("type" to "tls")) }.second, "GET", "/proxy/crypto/v1/assets?type=tls&$tq", null)
        assertRequest(exchange { inv.getAsset("as-1") }.second, "GET", "/proxy/crypto/v1/assets/as-1?$tq", null)
        // Caller-supplied tenantId in the query wins over the activated tenant.
        assertRequest(exchange { inv.getAssetStats("other-tenant") }.second, "GET", "/proxy/crypto/v1/assets/stats?tenantId=other-tenant", null)
        assertRequest(exchange { inv.getReadinessScore("other-tenant") }.second, "GET", "/proxy/crypto/v1/readiness?tenantId=other-tenant", null)

        assertRequest(exchange { inv.discoverAssets(DiscoverAssetsRequest(listOf("10.0.0.1"), listOf("tls"), meta), "i1") }.second,
            "POST", "/proxy/crypto/v1/assets/discover?$tq",
            withTenant("""{"targets":["10.0.0.1"],"modes":["tls"],"options":{"owner":"team"}}"""), "i1")
        assertRequest(exchange { inv.discoverAssets(DiscoverAssetsRequest()) }.second,
            "POST", "/proxy/crypto/v1/assets/discover?$tq", withTenant("{}"))
        assertRequest(exchange { inv.discoverAssetsFromSource("code_repo") }.second,
            "POST", "/proxy/crypto/v1/assets/discover?$tq", withTenant("""{"source":"code_repo"}"""))
    }

    @Test
    fun kmsClient() {
        val kms = client.kms
        val (created, createReq) = exchange("""{"keyId":"k1"}""") {
            kms.createKey(CreateKeyRequest("ml-dsa-65", "signing", meta, true, "hsm"), "i1")
        }
        assertEquals("k1", created["keyId"]!!.jsonPrimitive.content)
        assertEquals("POST", createReq.method)
        assertEquals("/proxy/kms/v1/keys?$tq", createReq.path)
        assertEquals("i1", createReq.getHeader("idempotency-key"))
        val createBody = kotlinx.serialization.json.Json.parseToJsonElement(createReq.body.readUtf8()) as JsonObject
        assertEquals(listOf("keyId", "keyType", "algorithm", "metadata", "exportable", "custodyEnforcement", "tenantId"), createBody.keys.toList())
        assertTrue(Regex("^[0-9a-f-]{36}$").matches(createBody["keyId"]!!.jsonPrimitive.content))
        assertEquals("data", createBody["keyType"]!!.jsonPrimitive.content)
        assertEquals("""{"owner":"team","purpose":"signing"}""", createBody["metadata"].toString())
        assertEquals("true", createBody["exportable"].toString())
        assertEquals("\"hsm\"", createBody["custodyEnforcement"].toString())

        val minimalReq = exchange { kms.createKey(CreateKeyRequest("ml-kem-768", "kem")) }.second
        val minimalBody = kotlinx.serialization.json.Json.parseToJsonElement(minimalReq.body.readUtf8()) as JsonObject
        assertEquals(listOf("keyId", "keyType", "algorithm", "metadata", "tenantId"), minimalBody.keys.toList())
        assertEquals("""{"purpose":"kem"}""", minimalBody["metadata"].toString())
        assertNull(minimalReq.getHeader("idempotency-key"))

        assertRequest(exchange { kms.listKeys() }.second, "GET", "/proxy/kms/v1/keys?$tq", null)
        assertRequest(exchange { kms.getKey("k1") }.second, "GET", "/proxy/kms/v1/keys/k1?$tq", null)
        assertRequest(exchange { kms.rotateKey("k1", "i2") }.second, "POST", "/proxy/kms/v1/keys/k1/rotate?$tq", null, "i2")
        assertRequest(exchange { kms.rotateKey("k1") }.second, "POST", "/proxy/kms/v1/keys/k1/rotate?$tq", null)
        assertRequest(exchange { kms.deleteKey("k1") }.second, "DELETE", "/proxy/kms/v1/keys/k1?$tq", null)

        val (sig, signReq) = exchange("""{"signature":"AQID"}""") { kms.sign("k1", byteArrayOf(9, 8), "i3") }
        assertEquals(listOf<Byte>(1, 2, 3), sig.toList())
        assertRequest(signReq, "POST", "/proxy/kms/v1/keys/k1/sign?$tq", withTenant("""{"data":"CQg="}"""), "i3")

        for ((response, expected) in listOf("""{"valid":true}""" to true, """{"valid":false}""" to false, """{}""" to false, """{"valid":"true"}""" to true, """{"valid":{}}""" to false)) {
            val (ok, verifyReq) = exchange(response) { kms.verify("k1", byteArrayOf(1), byteArrayOf(2)) }
            assertEquals(expected, ok, response)
            assertRequest(verifyReq, "POST", "/proxy/kms/v1/keys/k1/verify?$tq", withTenant("""{"data":"AQ==","signature":"Ag=="}"""))
        }

        val (wrapped, wrapReq) = exchange("""{"wrappedKey":"BAU="}""") { kms.wrap("k1", byteArrayOf(7), "i4") }
        assertEquals(listOf<Byte>(4, 5), wrapped.toList())
        assertRequest(wrapReq, "POST", "/proxy/kms/v1/keys/k1/wrap?$tq", withTenant("""{"dataKey":"Bw=="}"""), "i4")
        assertRequest(exchange("""{"wrappedKey":"BAU="}""") { kms.wrap("k1", byteArrayOf(7)) }.second,
            "POST", "/proxy/kms/v1/keys/k1/wrap?$tq", withTenant("""{"dataKey":"Bw=="}"""))

        val (unwrapped, unwrapReq) = exchange("""{"dataKey":"Bw=="}""") { kms.unwrap("k1", byteArrayOf(4, 5), "i5") }
        assertEquals(listOf<Byte>(7), unwrapped.toList())
        assertRequest(unwrapReq, "POST", "/proxy/kms/v1/keys/k1/unwrap?$tq", withTenant("""{"wrappedKey":"BAU="}"""), "i5")
        assertRequest(exchange("""{"dataKey":"Bw=="}""") { kms.unwrap("k1", byteArrayOf(4, 5)) }.second,
            "POST", "/proxy/kms/v1/keys/k1/unwrap?$tq", withTenant("""{"wrappedKey":"BAU="}"""))

        // A 2xx without the expected field, or with a non-base64 field, fails closed.
        server.enqueue(MockResponse().setBody("""{}"""))
        val missing = assertFailsWith<QnsiApiException> { kms.sign("k1", byteArrayOf(1)) }
        assertEquals("qnsi: api error 200: kms.sign: response missing signature", missing.message)
        server.takeRequest()
        server.enqueue(MockResponse().setBody("""{"wrappedKey":{"nested":true}}"""))
        assertFailsWith<QnsiApiException> { kms.wrap("k1", byteArrayOf(1)) }
        server.takeRequest()
        server.enqueue(MockResponse().setBody("""{"dataKey":"!!not base64!!"}"""))
        val invalid = assertFailsWith<QnsiApiException> { kms.unwrap("k1", byteArrayOf(1)) }
        assertEquals("qnsi: api error 200: kms.unwrap: dataKey is not valid base64", invalid.message)
        server.takeRequest()
    }

    @Test
    fun searchClient() {
        val search = client.search
        assertRequest(exchange { search.createIndex(CreateIndexRequest("docs", 3, "cosine", "hnsw", meta), "i1") }.second,
            "POST", "/proxy/search/v1/indexes?$tq",
            withTenant("""{"name":"docs","dimensions":3,"metric":"cosine","algorithm":"hnsw","metadata":{"owner":"team"}}"""), "i1")
        assertRequest(exchange { search.createIndex(CreateIndexRequest("docs", 3)) }.second,
            "POST", "/proxy/search/v1/indexes?$tq", withTenant("""{"name":"docs","dimensions":3}"""))
        assertRequest(exchange { search.listIndexes() }.second, "GET", "/proxy/search/v1/indexes?$tq", null)
        assertRequest(exchange("", 204) { search.deleteIndex("docs") }.second, "DELETE", "/proxy/search/v1/indexes/docs?$tq", null)

        val vectors = listOf(Vector("v1", listOf(0.5, 1.0), meta), Vector("v2", listOf(0.25)))
        assertRequest(exchange { search.upsertVectors("docs", vectors, "i2") }.second,
            "POST", "/proxy/search/v1/indexes/docs/vectors?$tq",
            withTenant("""{"vectors":[{"id":"v1","values":[0.5,1.0],"metadata":{"owner":"team"}},{"id":"v2","values":[0.25]}]}"""), "i2")
        assertRequest(exchange { search.upsertVectors("docs", emptyList()) }.second,
            "POST", "/proxy/search/v1/indexes/docs/vectors?$tq", withTenant("""{"vectors":[]}"""))

        assertRequest(exchange { search.query("docs", QueryRequest(listOf(0.5), 2, meta)) }.second,
            "POST", "/proxy/search/v1/indexes/docs/query?$tq", withTenant("""{"vector":[0.5],"topK":2,"filter":{"owner":"team"}}"""))
    }

    @Test
    fun storageClient() {
        val storage = client.storage
        val full = PutObjectInput(byteArrayOf(1, 2, 3), "text/plain", "ml-kem-768", meta)
        assertRequest(exchange { storage.putObject("b1", "k1", full, "i1") }.second,
            "PUT", "/proxy/storage/v1/buckets/b1/objects/k1?$tq",
            withTenant("""{"dataB64":"AQID","contentType":"text/plain","sseAlgorithm":"ml-kem-768","metadata":{"owner":"team"}}"""), "i1")
        assertRequest(exchange { storage.putObject("b1", "k1", PutObjectInput(byteArrayOf())) }.second,
            "PUT", "/proxy/storage/v1/buckets/b1/objects/k1?$tq", withTenant("""{"dataB64":""}"""))

        val (obj, getReq) = exchange("""{"dataB64":"AQID","size":3}""") { storage.getObject("b1", "k1") }
        assertEquals(listOf<Byte>(1, 2, 3), obj.data.toList())
        assertEquals("3", obj.descriptor["size"].toString())
        assertRequest(getReq, "GET", "/proxy/storage/v1/buckets/b1/objects/k1?$tq", null)

        server.enqueue(MockResponse().setBody("""{"size":3}"""))
        assertEquals("qnsi: api error 200: storage.getObject: response missing dataB64",
            assertFailsWith<QnsiApiException> { storage.getObject("b1", "k1") }.message)
        server.takeRequest()
        server.enqueue(MockResponse().setBody("""{"dataB64":"%%%"}"""))
        assertEquals("qnsi: api error 200: storage.getObject: dataB64 is not valid base64",
            assertFailsWith<QnsiApiException> { storage.getObject("b1", "k1") }.message)
        server.takeRequest()

        assertRequest(exchange("", 204) { storage.deleteObject("b1", "k1") }.second, "DELETE", "/proxy/storage/v1/buckets/b1/objects/k1?$tq", null)
        assertRequest(exchange { storage.listObjects("b1") }.second, "GET", "/proxy/storage/v1/buckets/b1/objects?$tq", null)
        assertRequest(exchange { storage.listObjects("b1", mapOf("prefix" to "a/b")) }.second,
            "GET", "/proxy/storage/v1/buckets/b1/objects?prefix=a%2Fb&$tq", null)
        assertRequest(exchange { storage.listBuckets() }.second, "GET", "/proxy/storage/v1/buckets?$tq", null)
    }

    @Test
    fun tenantClient() {
        val t = client.tenant
        assertRequest(exchange { t.createTenant(CreateTenantRequest("Acme", "acme", "free", "parent-1", meta), "i1") }.second,
            "POST", "/proxy/tenant/v1/tenants?$tq",
            withTenant("""{"name":"Acme","slug":"acme","tier":"free","parentTenantId":"parent-1","metadata":{"owner":"team"}}"""), "i1")
        assertRequest(exchange { t.createTenant(CreateTenantRequest("Acme")) }.second,
            "POST", "/proxy/tenant/v1/tenants?$tq", withTenant("""{"name":"Acme"}"""))
        assertRequest(exchange { t.getTenant("t-1") }.second, "GET", "/proxy/tenant/v1/tenants/t-1?$tq", null)
        assertRequest(exchange { t.updateTenant("t-1", meta, "i2") }.second, "PATCH", "/proxy/tenant/v1/tenants/t-1?$tq",
            withTenant("""{"owner":"team"}"""), "i2")
        assertRequest(exchange { t.updateTenant("t-1", meta) }.second, "PATCH", "/proxy/tenant/v1/tenants/t-1?$tq",
            withTenant("""{"owner":"team"}"""))
        assertRequest(exchange { t.listTenants() }.second, "GET", "/proxy/tenant/v1/tenants?$tq", null)
        assertRequest(exchange { t.listTenants(mapOf("tier" to "free")) }.second, "GET", "/proxy/tenant/v1/tenants?tier=free&$tq", null)
        assertRequest(exchange { t.getCryptoPolicy("t-1") }.second, "GET", "/proxy/tenant/v1/tenants/t-1/crypto-policy?$tq", null)
        val policy = buildJsonObject { put("tenantId", "t-1"); put("mode", "pqc") }
        // A body that already carries tenantId is sent unchanged (caller-supplied wins).
        assertRequest(exchange { t.upsertCryptoPolicy("t-1", policy, "i3") }.second, "PUT", "/proxy/tenant/v1/tenants/t-1/crypto-policy?$tq",
            """{"tenantId":"t-1","mode":"pqc"}""", "i3")
        assertRequest(exchange { t.upsertCryptoPolicy("t-1", policy) }.second, "PUT", "/proxy/tenant/v1/tenants/t-1/crypto-policy?$tq",
            """{"tenantId":"t-1","mode":"pqc"}""")
        assertRequest(exchange { t.getCurrentHealth("t-1") }.second, "GET", "/proxy/tenant/v1/tenants/t-1/health?$tq", null)
        assertRequest(exchange { t.getCurrentQuotas("t-1") }.second, "GET", "/proxy/tenant/v1/tenants/t-1/quotas?$tq", null)
    }

    @Test
    fun vaultClient() {
        val vault = client.vault
        assertRequest(exchange { vault.createSecret(CreateSecretRequest("db", "cGFzcw==", "ml-kem-768", meta), "i1") }.second,
            "POST", "/proxy/vault/v1/secrets?$tq",
            withTenant("""{"name":"db","payload":"cGFzcw==","metadata":{"owner":"team","algorithm":"ml-kem-768"}}"""), "i1")
        assertRequest(exchange { vault.createSecret(CreateSecretRequest("db", "cGFzcw==")) }.second,
            "POST", "/proxy/vault/v1/secrets?$tq", withTenant("""{"name":"db","payload":"cGFzcw==","metadata":{}}"""))

        assertRequest(exchange { vault.getSecret("a b/c") }.second, "GET", "/proxy/vault/v1/secrets/a%20b%2Fc?$tq", null)
        assertRequest(exchange { vault.getSecretVersion("s1", 2) }.second, "GET", "/proxy/vault/v1/secrets/s1/versions/2?$tq", null)

        assertRequest(exchange { vault.rotateSecret("s1", "bmV3", "ml-kem-1024", "i2") }.second,
            "POST", "/proxy/vault/v1/secrets/s1/rotate?$tq",
            withTenant("""{"newPayload":"bmV3","metadata":{"algorithm":"ml-kem-1024"}}"""), "i2")
        assertRequest(exchange { vault.rotateSecret("s1", "bmV3") }.second,
            "POST", "/proxy/vault/v1/secrets/s1/rotate?$tq", withTenant("""{"newPayload":"bmV3"}"""))

        assertRequest(exchange { vault.deleteSecret("s1") }.second, "DELETE", "/proxy/vault/v1/secrets/s1?$tq", null)
        assertRequest(exchange { vault.listSecretVersions("s1") }.second, "GET", "/proxy/vault/v1/secrets/s1/versions?$tq", null)
        assertRequest(exchange { vault.listDynamicSecretEngines() }.second, "GET", "/proxy/vault/v1/dynamic-secrets/engines?$tq", null)

        val config = DynamicSecretConfigRequest("pg", "postgresql", "conn-ref")
        assertRequest(exchange { vault.createDynamicSecretConfig(config) }.second, "POST", "/proxy/vault/v1/dynamic-secrets/configs?$tq",
            withTenant("""{"name":"pg","engineType":"postgresql","connectionRef":"conn-ref"}"""))
        assertRequest(exchange { vault.listDynamicSecretConfigs() }.second, "GET", "/proxy/vault/v1/dynamic-secrets/configs?$tq", null)
        assertRequest(exchange { vault.requestCredentials("cfg") }.second, "POST", "/proxy/vault/v1/dynamic-secrets/configs/cfg/credentials?$tq",
            withTenant("{}"))
        assertRequest(exchange { vault.listLeases("cfg") }.second, "GET", "/proxy/vault/v1/dynamic-secrets/configs/cfg/leases?$tq", null)
        assertRequest(exchange { vault.renewLease("l1") }.second, "POST", "/proxy/vault/v1/dynamic-secrets/leases/l1/renew?$tq", withTenant("{}"))
        assertRequest(exchange { vault.revokeLease("l1") }.second, "POST", "/proxy/vault/v1/dynamic-secrets/leases/l1/revoke?$tq", null)
        assertRequest(exchange { vault.getDynamicSecretStats() }.second, "GET", "/proxy/vault/v1/dynamic-secrets/stats?$tq", null)
    }

    @Test
    fun activationAccessorsUseTheCachedHandshake() {
        assertEquals(tenant, client.tenantId())
        assertEquals("free", client.tier())
        assertFalse(client.limits().vaultEnabled)
        // Served from the activation cache: no further request reached the server.
        assertEquals(1, server.requestCount)
    }
}
