package com.heossi.qnsi

import com.heossi.qnsi.internal.Internal
import com.heossi.qnsi.internal.RequestOptions
import com.heossi.qnsi.internal.parseApiError
import kotlinx.serialization.json.Json
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

/**
 * Transport and activation behaviour (internal/Internal.kt, internal/Activation.kt)
 * against a local HTTP server: activation error mapping, the activation cache and its
 * expiry, the single 401 retry, tenant injection rules, session requests, and error
 * parsing.
 */
class TransportTest {
    private lateinit var server: MockWebServer

    private val tenant = "11111111-1111-1111-1111-111111111111"

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @AfterTest
    fun tearDown() {
        server.shutdown()
    }

    private fun base(): String = server.url("/").toString().trimEnd('/')

    private fun internal(): Internal = Internal("key_test", base(), 5_000L)

    private fun activation(tenantId: String = tenant, expiresInSeconds: Int = 3600): String =
        """{"activated":true,"tenantId":"$tenantId","tier":"free","limits":{},""" +
            """"activationToken":"tok","expiresInSeconds":$expiresInSeconds,"activatedAt":"2026-12-14T00:00:00Z"}"""

    private fun enqueue(status: Int, body: String) = server.enqueue(MockResponse().setResponseCode(status).setBody(body))

    // ---- activation error mapping ----

    @Test
    fun activationUnauthorizedUsesServerFieldsOrDefaults() {
        val cases = listOf(
            """{"activated":false,"error":"key revoked","code":"KEY_REVOKED"}""" to ("KEY_REVOKED" to "key revoked"),
            """{"error":"","code":""}""" to ("INVALID_API_KEY" to "invalid API key"),
            """{"error":7,"code":{"x":1}}""" to ("INVALID_API_KEY" to "7"),
            "" to ("INVALID_API_KEY" to "invalid API key"),
            "not json" to ("INVALID_API_KEY" to "invalid API key"),
            "[1]" to ("INVALID_API_KEY" to "invalid API key"),
        )
        for ((body, expected) in cases) {
            enqueue(401, body)
            val ex = assertFailsWith<QnsiAuthException> { internal().ensureActivated() }
            assertEquals(expected.first, ex.code, body)
            assertEquals("qnsi: auth error (${expected.first}): ${expected.second}", ex.message, body)
            val req = server.takeRequest()
            assertEquals("POST", req.method)
            assertEquals("/billing/v1/sdk/activate", req.path)
            assertEquals("Bearer key_test", req.getHeader("authorization"))
            assertEquals("application/json", req.getHeader("accept"))
            assertEquals("""{"sdkId":"qnsi-jvm","sdkVersion":"0.5.0","runtime":"jvm"}""", req.body.readUtf8())
        }
    }

    @Test
    fun activationRateLimitIsAnAuthError() {
        enqueue(429, """{"error":"slow down"}""")
        val ex = assertFailsWith<QnsiAuthException> { internal().ensureActivated() }
        assertEquals("RATE_LIMITED", ex.code)
        assertEquals("qnsi: auth error (RATE_LIMITED): activation rate limited; retry shortly", ex.message)
    }

    @Test
    fun activationOtherFailuresAreApiErrors() {
        enqueue(503, """{"error":"billing down","code":"UNAVAILABLE"}""")
        var ex = assertFailsWith<QnsiApiException> { internal().ensureActivated() }
        assertEquals(503, ex.statusCode)
        assertEquals("UNAVAILABLE", ex.code)
        assertEquals("""{"error":"billing down","code":"UNAVAILABLE"}""", ex.body)
        assertEquals("qnsi: api error 503 UNAVAILABLE: billing down", ex.message)

        enqueue(500, "")
        ex = assertFailsWith { internal().ensureActivated() }
        assertNull(ex.code)
        assertNull(ex.body)
        assertEquals("qnsi: api error 500: activation failed (HTTP 500)", ex.message)

        enqueue(400, "<html>bad</html>")
        ex = assertFailsWith { internal().ensureActivated() }
        assertEquals("<html>bad</html>", ex.body)
        assertEquals("qnsi: api error 400: activation failed (HTTP 400)", ex.message)
    }

    @Test
    fun malformedSuccessfulActivationFailsClosed() {
        enqueue(200, "{not json")
        val ex = assertFailsWith<QnsiApiException> { internal().ensureActivated() }
        assertEquals(200, ex.statusCode)
        assertEquals("qnsi: api error 200: invalid activation response from platform", ex.message)
    }

    @Test
    fun activationTransportFailureIsANetworkError() {
        val url = base()
        server.shutdown()
        val ex = assertFailsWith<QnsiNetworkException> { Internal("key_test", url, 2_000L).ensureActivated() }
        assertEquals("qnsi: network error calling POST $url/billing/v1/sdk/activate", ex.message)
        assertIs<IOException>(ex.cause)
    }

    @Test
    fun requestTransportFailureIsANetworkError() {
        enqueue(200, activation())
        val t = internal()
        t.ensureActivated()
        val url = base()
        server.shutdown()
        val ex = assertFailsWith<QnsiNetworkException> { t.execute("get", "/proxy/kms/v1/keys", null, RequestOptions()) }
        assertEquals("qnsi: network error calling get $url/proxy/kms/v1/keys?tenantId=$tenant", ex.message)
    }

    // ---- activation cache ----

    @Test
    fun activationIsCachedUntilNearExpiry() {
        enqueue(200, activation())
        val t = internal()
        val first = t.ensureActivated()
        assertSame(first, t.ensureActivated())
        assertEquals(1, server.requestCount)

        // expiresInSeconds inside the 60 s refresh buffer: every call re-handshakes.
        val short = internal()
        enqueue(200, activation(expiresInSeconds = 30))
        enqueue(200, activation(expiresInSeconds = 30))
        val a = short.ensureActivated()
        val b = short.ensureActivated()
        assertTrue(a !== b)
        assertEquals(3, server.requestCount)

        t.invalidateActivation()
        enqueue(200, activation())
        t.ensureActivated()
        assertEquals(4, server.requestCount)
    }

    @Test
    fun concurrentCallersShareOneActivation() {
        val activationArrived = CountDownLatch(1)
        val release = CountDownLatch(1)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                activationArrived.countDown()
                release.await(10, TimeUnit.SECONDS)
                return MockResponse().setBody(activation())
            }
        }
        val t = internal()
        var first: Any? = null
        var second: Any? = null
        val a = thread { first = t.ensureActivated() }
        assertTrue(activationArrived.await(10, TimeUnit.SECONDS))
        // Thread b finds no cached activation and waits on the lock thread a holds.
        val b = thread { second = t.ensureActivated() }
        val deadline = System.currentTimeMillis() + 10_000
        while (b.state != Thread.State.BLOCKED && System.currentTimeMillis() < deadline) Thread.sleep(1)
        assertEquals(Thread.State.BLOCKED, b.state)
        release.countDown()
        a.join(10_000)
        b.join(10_000)
        // b re-checks under the lock and reuses a's result instead of a second handshake.
        assertSame(first, second)
        assertEquals(1, server.requestCount)
    }

    // ---- execute / requestJson ----

    @Test
    fun unauthorizedRequestReactivatesAndRetriesExactlyOnce() {
        enqueue(200, activation())
        enqueue(401, """{"code":"EXPIRED"}""")
        enqueue(200, activation(tenantId = "22222222-2222-2222-2222-222222222222"))
        enqueue(401, """{"code":"STILL_UNAUTHORIZED","message":"no"}""")
        val ex = assertFailsWith<QnsiApiException> {
            internal().execute("POST", "/proxy/x", """{"a":1}""", RequestOptions(idempotencyKey = "idem"))
        }
        assertEquals(401, ex.statusCode)
        assertEquals("STILL_UNAUTHORIZED", ex.code)
        server.takeRequest()
        val firstTry = server.takeRequest()
        assertEquals("""{"a":1,"tenantId":"$tenant"}""", firstTry.body.readUtf8())
        server.takeRequest()
        val retry = server.takeRequest()
        // The retry carries the tenant of the NEW activation, and the same idempotency key.
        assertEquals("/proxy/x?tenantId=22222222-2222-2222-2222-222222222222", retry.path)
        assertEquals("""{"a":1,"tenantId":"22222222-2222-2222-2222-222222222222"}""", retry.body.readUtf8())
        assertEquals("idem", retry.getHeader("idempotency-key"))
        assertEquals(4, server.requestCount)
    }

    @Test
    fun bodiesAreInjectedOnlyWhenTheyAreJsonObjectsWithoutTenant() {
        enqueue(200, activation())
        val t = internal()
        t.ensureActivated()
        server.takeRequest()
        val cases = listOf(
            "not json" to "not json",
            "[1,2]" to "[1,2]",
            """{"tenantId":"caller"}""" to """{"tenantId":"caller"}""",
            "{}" to """{"tenantId":"$tenant"}""",
        )
        for ((sent, expected) in cases) {
            enqueue(200, "{}")
            t.execute("PATCH", "/proxy/y", sent, RequestOptions())
            assertEquals(expected, server.takeRequest().body.readUtf8())
        }
    }

    @Test
    fun emptyActivatedTenantIsNeverInjected() {
        enqueue(200, activation(tenantId = ""))
        enqueue(200, "{}")
        val t = internal()
        t.execute("POST", "/proxy/z?mode=a", """{"k":"v"}""", RequestOptions(query = mapOf("q" to "1", "skip" to null)))
        server.takeRequest()
        val req = server.takeRequest()
        // Path already carrying '?' gets '&'; null-valued query entries are dropped.
        assertEquals("/proxy/z?mode=a&q=1", req.path)
        assertEquals("""{"k":"v"}""", req.body.readUtf8())
    }

    @Test
    fun methodsWithAndWithoutRequestBodies() {
        enqueue(200, activation())
        val t = internal()
        for (method in listOf("POST", "PUT", "PATCH", "DELETE", "GET")) {
            enqueue(200, "{}")
            t.execute(method, "/proxy/m", null, RequestOptions())
        }
        server.takeRequest()
        for (method in listOf("POST", "PUT", "PATCH")) {
            val req = server.takeRequest()
            assertEquals(method, req.method)
            assertEquals("0", req.getHeader("content-length"))
            assertNull(req.getHeader("content-type"))
        }
        for (method in listOf("DELETE", "GET")) {
            val req = server.takeRequest()
            assertEquals(method, req.method)
            assertNull(req.getHeader("content-length"))
        }
    }

    @Test
    fun requestJsonNormalisesEmptyAndNonObjectBodies() {
        enqueue(200, activation())
        val t = internal()
        enqueue(204, "")
        assertEquals("", t.execute("DELETE", "/proxy/a", null, RequestOptions()))
        enqueue(204, "")
        assertEquals("{}", t.requestJson("DELETE", "/proxy/a", null).toString())
        enqueue(200, "")
        assertEquals("{}", t.requestJson("GET", "/proxy/a", null).toString())
        enqueue(200, "[1]")
        assertEquals("{}", t.requestJson("GET", "/proxy/a", null).toString())
        enqueue(200, """{"a":[1]}""")
        assertEquals("""{"a":[1]}""", t.requestJson("GET", "/proxy/a", null).toString())
    }

    // ---- session requests (no activation) ----

    @Test
    fun sessionRequestsSendExplicitCredentialsOnly() {
        val t = internal()
        enqueue(200, """{"ok":true}""")
        assertEquals("""{"ok":true}""", t.requestJsonSession("POST", "/auth/x", "{}", "jwt-1", "t-1").toString())
        var req = server.takeRequest()
        assertEquals("Bearer jwt-1", req.getHeader("authorization"))
        assertEquals("t-1", req.getHeader("x-qnsi-tenant-id"))
        // No tenantId injection on session requests.
        assertEquals("{}", req.body.readUtf8())

        enqueue(200, "[]")
        assertEquals("{}", t.requestJsonSession("GET", "/auth/y", null, null, null, RequestOptions(idempotencyKey = "s")).toString())
        req = server.takeRequest()
        assertNull(req.getHeader("authorization"))
        assertNull(req.getHeader("x-qnsi-tenant-id"))
        assertEquals("s", req.getHeader("idempotency-key"))
        assertEquals("/auth/y", req.path)

        enqueue(204, "")
        assertEquals("{}", t.requestJsonSession("POST", "/auth/z", null, "jwt", null).toString())
        enqueue(204, "")
        assertEquals("", t.executeSession("POST", "/auth/z", null, RequestOptions(), "jwt", null))

        enqueue(403, """{"error":"forbidden"}""")
        val ex = assertFailsWith<QnsiApiException> { t.executeSession("GET", "/auth/w", null, RequestOptions(), "jwt", "t") }
        assertEquals(403, ex.statusCode)
        assertEquals("qnsi: api error 403: forbidden", ex.message)
        // Session calls never activate.
        assertTrue(server.requestCount == 5)
    }

    // ---- error parsing ----

    @Test
    fun parseApiErrorExtractsCodeAndMessage() {
        val json = Json { ignoreUnknownKeys = true }
        fun check(raw: String, code: String?, message: String, body: String?) {
            val ex = parseApiError(json, 418, raw)
            assertEquals(418, ex.statusCode, raw)
            assertEquals(code, ex.code, raw)
            assertEquals(body, ex.body, raw)
            assertEquals("qnsi: api error 418${if (code != null) " $code" else ""}: $message", ex.message, raw)
        }
        check("""{"code":"C","message":"m","error":"e"}""", "C", "m", """{"code":"C","message":"m","error":"e"}""")
        check("""{"message":null,"error":"e"}""", null, "e", """{"message":null,"error":"e"}""")
        check("""{"code":{"nested":1},"message":["x"]}""", null, "HTTP 418", """{"code":{"nested":1},"message":["x"]}""")
        check("""{"code":null}""", null, "HTTP 418", """{"code":null}""")
        check("[1]", null, "[1]", "[1]")
        check("plain text", null, "plain text", "plain text")
        check("", null, "HTTP 418", null)
    }
}
