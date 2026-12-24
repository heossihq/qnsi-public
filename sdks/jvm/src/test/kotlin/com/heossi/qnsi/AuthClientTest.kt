package com.heossi.qnsi

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** AuthClient session handling and wire contract against a local HTTP server. */
class AuthClientTest {
    private lateinit var server: MockWebServer
    private lateinit var auth: AuthClient

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
        auth = QnsiClient("key_test", server.url("/").toString().trimEnd('/')).auth
    }

    @AfterTest
    fun tearDown() {
        server.shutdown()
    }

    private fun reply(body: String, status: Int = 200) = server.enqueue(MockResponse().setResponseCode(status).setBody(body))

    private fun assertNoCredentials(req: RecordedRequest) {
        assertNull(req.getHeader("authorization"))
        assertNull(req.getHeader("x-qnsi-tenant-id"))
    }

    @Test
    fun postLoginOperationsRequireASession() {
        val body = buildJsonObject { put("x", 1) }
        val calls = listOf<() -> Any>(
            { auth.revoke("rt") }, { auth.mfaChallenge(body) }, { auth.mfaVerify(body) },
            { auth.evaluateRisk(body) }, { auth.listRiskPolicies() },
        )
        for (call in calls) {
            val ex = assertFailsWith<IllegalStateException> { call() }
            assertEquals("Not logged in: call AuthClient.login(...) first", ex.message)
        }
        assertNull(auth.session())
        assertEquals(0, server.requestCount)
    }

    @Test
    fun loginWithoutAccessTokenCachesNoSession() {
        reply("""{"mfaRequired":true}""")
        val resp = auth.login(LoginRequest("a@b.co", "pw", "t1"))
        assertEquals("""{"mfaRequired":true}""", resp.toString())
        assertNull(auth.session())
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/edge/auth/login", req.path)
        assertEquals("""{"email":"a@b.co","password":"pw","tenantId":"t1"}""", req.body.readUtf8())
        assertNoCredentials(req)

        // Token shapes that are not a string or a {"token": "..."} object are ignored.
        for (shape in listOf("""{"accessToken":[1]}""", """{"accessToken":{"token":{"x":1}}}""", """{"accessToken":{}}""")) {
            reply(shape)
            auth.login(LoginRequest("a@b.co", "pw", "t1"))
            server.takeRequest()
            assertNull(auth.session(), shape)
        }
    }

    @Test
    fun sessionLifecycleAndSessionAuthenticatedRoutes() {
        // Refresh before login: returns the body, caches nothing.
        reply("""{"accessToken":"at_0"}""")
        auth.refreshToken("rt_0")
        var req = server.takeRequest()
        assertEquals("/edge/auth/token/refresh", req.path)
        assertEquals("""{"refreshToken":"rt_0"}""", req.body.readUtf8())
        assertNoCredentials(req)
        assertNull(auth.session())

        // Object-form tokens are unwrapped.
        reply("""{"accessToken":{"token":"at_1"},"refreshToken":{"token":"rt_1"}}""")
        auth.login(LoginRequest("a@b.co", "pw", "t1"))
        server.takeRequest()
        assertEquals(AuthClient.Session("at_1", "rt_1", "t1"), auth.session())

        // Refresh without a new access token leaves the session unchanged.
        reply("""{"error":"none"}""")
        auth.refreshToken("rt_1")
        server.takeRequest()
        assertEquals(AuthClient.Session("at_1", "rt_1", "t1"), auth.session())

        // Refresh with only a new access token keeps the old refresh token.
        reply("""{"accessToken":"at_2"}""")
        auth.refreshToken("rt_1")
        server.takeRequest()
        assertEquals(AuthClient.Session("at_2", "rt_1", "t1"), auth.session())

        // Refresh with both rotates both.
        reply("""{"accessToken":"at_3","refreshToken":"rt_3"}""")
        auth.refreshToken("rt_1")
        server.takeRequest()
        assertEquals(AuthClient.Session("at_3", "rt_3", "t1"), auth.session())

        val body = buildJsonObject { put("factor", "totp") }
        for ((path, call) in listOf<Pair<String, () -> Any>>(
            "/auth/mfa/challenge" to { auth.mfaChallenge(body) },
            "/auth/mfa/verify" to { auth.mfaVerify(body) },
            "/auth/risk/evaluate" to { auth.evaluateRisk(body) },
        )) {
            reply("""{"ok":true}""")
            assertEquals("""{"ok":true}""", call().toString())
            req = server.takeRequest()
            assertEquals("POST", req.method)
            assertEquals(path, req.path)
            assertEquals("""{"factor":"totp"}""", req.body.readUtf8())
            assertEquals("Bearer at_3", req.getHeader("authorization"))
            assertEquals("t1", req.getHeader("x-qnsi-tenant-id"))
        }

        reply("""{"policies":[]}""")
        assertEquals("""{"policies":[]}""", auth.listRiskPolicies().toString())
        req = server.takeRequest()
        assertEquals("GET", req.method)
        assertEquals("/auth/risk/policies", req.path)
        assertEquals("Bearer at_3", req.getHeader("authorization"))

        reply("", 204)
        auth.revoke("rt_3")
        req = server.takeRequest()
        assertEquals("/auth/token/revoke", req.path)
        assertEquals("""{"token":"rt_3"}""", req.body.readUtf8())

        reply("""{"message":"session expired"}""", 401)
        val ex = assertFailsWith<QnsiApiException> { auth.listRiskPolicies() }
        assertEquals(401, ex.statusCode)
        // Session routes never run the API-key activation handshake.
        assertEquals(11, server.requestCount)
    }

    @Test
    fun clientConstructionRejectsBlankKeysWithoutNetwork() {
        for (key in listOf("", "   ")) {
            val ex = assertFailsWith<QnsiAuthException> { QnsiClient(key, server.url("/").toString()) }
            assertNull(ex.code)
            assertEquals("qnsi: auth error: api key required (sign up at https://platform.qnsi.heossi.com/sign-in)", ex.message)
        }
        // Default base URL and timeout: construction alone performs no activation.
        val defaults = QnsiClient("key_test")
        assertTrue(defaults.surface !== QnsiClient("key_test").surface)
        assertEquals("https://api.qnsi.heossi.com", QnsiClient.DEFAULT_BASE_URL)
        assertEquals(15_000L, QnsiClient.DEFAULT_TIMEOUT_MS)
        assertEquals(0, server.requestCount)
    }
}
