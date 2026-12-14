import Foundation
import XCTest
@testable import QNSI

/// A caller-supplied configuration subclass whose `copy()` does not return a
/// configuration; the transport must refuse it rather than share the caller's object.
private final class NonCopyingConfiguration: URLSessionConfiguration, @unchecked Sendable {
    override func copy(with zone: NSZone? = nil) -> Any { NSObject() }
}

private func networkFailure(
    _ body: () async throws -> Void,
    file: StaticString = #filePath,
    line: UInt = #line
) async -> (method: String, url: String, underlying: String)? {
    do {
        try await body()
        XCTFail("expected a network error", file: file, line: line)
    } catch QnsiError.network(let method, let url, let underlying) {
        return (method, url, underlying)
    } catch {
        XCTFail("expected a network error, got \(error)", file: file, line: line)
    }
    return nil
}

/// Transport, error-taxonomy and JSON edge contracts. These live in
/// `TransportSecurityTests` so the pre-push Swift filter runs them.
extension TransportSecurityTests {
    // MARK: Construction

    func testNonCopyingConfigurationIsRejectedAtConstruction() {
        XCTAssertThrowsError(try QnsiClient(apiKey: "test-key", sessionConfiguration: NonCopyingConfiguration())) { error in
            guard case QnsiError.network(let method, let url, let underlying) = error else {
                return XCTFail("expected network error, got \(error)")
            }
            XCTAssertEqual(method, "build")
            XCTAssertEqual(url, QnsiClient.defaultBaseUrl)
            XCTAssertEqual(underlying, "cannot copy session configuration")
        }
    }

    func testTrailingSlashBaseUrlIsNormalised() async throws {
        let client = try mockedClient(baseUrl: "https://mock.qnsi.test/")
        MockURLProtocol.enqueue(status: 200, body: activationBody)
        try await client.ensureActivated()
        XCTAssertEqual(MockURLProtocol.takeRecorded().first.map(\.url), "https://mock.qnsi.test/billing/v1/sdk/activate")
    }

    // MARK: Activation

    func testConcurrentCallersShareOneActivationHandshake() async throws {
        let client = try mockedClient()
        MockURLProtocol.enqueue(status: 200, body: activationBody, delay: 0.3)
        async let first = client.tenantId()
        async let second = client.tier()
        async let third = client.limits()
        let (tenant, tier, limits) = try await (first, second, third)
        XCTAssertEqual(tenant, "11111111-2222-3333-4444-555555555555")
        XCTAssertEqual(tier, "free")
        XCTAssertEqual(limits.storageGB, 1)
        XCTAssertFalse(limits.sseEnabled)
        XCTAssertEqual(MockURLProtocol.takeRecorded().count, 1, "one handshake for three concurrent callers")
    }

    func testActivationWithoutTenantFailsWithRawBody() async throws {
        let client = try mockedClient()
        MockURLProtocol.enqueue(status: 200, body: "{\"activated\":true}")
        do {
            try await client.ensureActivated()
            XCTFail("activation without tenant accepted")
        } catch QnsiError.api(let message, let status, let code, let body) {
            XCTAssertEqual(message, "invalid activation response from platform")
            XCTAssertEqual(status, 200)
            XCTAssertNil(code)
            XCTAssertEqual(body, "{\"activated\":true}")
        }
        MockURLProtocol.enqueue(status: 200, body: "not json")
        do {
            try await client.ensureActivated()
            XCTFail("non-JSON activation accepted")
        } catch QnsiError.api(let message, _, _, let body) {
            XCTAssertEqual(message, "invalid activation response from platform")
            XCTAssertEqual(body, "not json")
        }
    }

    func testActivationRejectionsMapToTaxonomy() async throws {
        let client = try mockedClient()
        MockURLProtocol.enqueue(status: 401, body: "")
        do {
            try await client.ensureActivated()
            XCTFail("401 accepted")
        } catch QnsiError.auth(let message, let code) {
            XCTAssertEqual(message, "invalid API key")
            XCTAssertEqual(code, "INVALID_API_KEY")
        }
        MockURLProtocol.enqueue(status: 401, body: "{\"error\":\"account suspended\",\"code\":\"ACCOUNT_SUSPENDED\"}")
        do {
            try await client.ensureActivated()
            XCTFail("401 accepted")
        } catch QnsiError.auth(let message, let code) {
            XCTAssertEqual(message, "account suspended")
            XCTAssertEqual(code, "ACCOUNT_SUSPENDED")
        }
        MockURLProtocol.enqueue(status: 429, body: "{\"error\":\"slow down\"}")
        do {
            try await client.ensureActivated()
            XCTFail("429 accepted")
        } catch QnsiError.auth(let message, let code) {
            XCTAssertEqual(message, "activation rate limited; retry shortly")
            XCTAssertEqual(code, "RATE_LIMITED")
        }
        MockURLProtocol.enqueue(status: 503, body: "{\"error\":\"maintenance\",\"code\":\"UNAVAILABLE\"}")
        do {
            try await client.ensureActivated()
            XCTFail("503 accepted")
        } catch QnsiError.api(let message, let status, let code, let body) {
            XCTAssertEqual(message, "maintenance")
            XCTAssertEqual(status, 503)
            XCTAssertEqual(code, "UNAVAILABLE")
            XCTAssertEqual(body, "{\"error\":\"maintenance\",\"code\":\"UNAVAILABLE\"}")
        }
        MockURLProtocol.enqueue(status: 500, body: "")
        do {
            try await client.ensureActivated()
            XCTFail("500 accepted")
        } catch QnsiError.api(let message, let status, let code, _) {
            XCTAssertEqual(message, "activation failed (HTTP 500)")
            XCTAssertEqual(status, 500)
            XCTAssertNil(code)
        }
        XCTAssertEqual(MockURLProtocol.takeRecorded().count, 5)
    }

    // MARK: Wire failures

    func testUnparseableUrlFailsBeforeAnyRequest() async throws {
        let client = try mockedClient(baseUrl: "https://mock qnsi.test")
        let failure = await networkFailure { try await client.ensureActivated() }
        XCTAssertEqual(failure?.method, "POST")
        XCTAssertEqual(failure?.url, "https://mock qnsi.test/billing/v1/sdk/activate")
        XCTAssertEqual(failure?.underlying, "invalid URL")
        XCTAssertTrue(MockURLProtocol.takeRecorded().isEmpty)
    }

    func testNonHttpResponseIsANetworkError() async throws {
        let client = try mockedClient()
        MockURLProtocol.enqueue(MockURLProtocol.Scripted(outcome: .nonHTTP, body: activationBody))
        let failure = await networkFailure { try await client.ensureActivated() }
        XCTAssertEqual(failure?.underlying, "non-HTTP response")
        XCTAssertEqual(failure?.url, "https://mock.qnsi.test/billing/v1/sdk/activate")
    }

    func testTransportFailureIsWrappedAsNetworkError() async throws {
        let client = try mockedClient()
        MockURLProtocol.enqueue(MockURLProtocol.Scripted(outcome: .failure(.notConnectedToInternet), body: ""))
        let failure = await networkFailure { try await client.ensureActivated() }
        XCTAssertEqual(failure?.method, "POST")
        XCTAssertTrue(failure?.underlying.contains("NSURLErrorDomain") == true, failure?.underlying ?? "")
        XCTAssertTrue(failure?.underlying.contains("-1009") == true, failure?.underlying ?? "")
    }

    // MARK: Error bodies

    func testNonJsonAndEmptyErrorBodies() async throws {
        let client = try mockedClient()
        MockURLProtocol.enqueue(status: 200, body: activationBody)
        MockURLProtocol.enqueue(status: 502, body: "upstream timeout")
        do {
            _ = try await client.kms.listKeys()
            XCTFail("502 accepted")
        } catch QnsiError.api(let message, let status, let code, let body) {
            XCTAssertEqual(message, "upstream timeout")
            XCTAssertEqual(status, 502)
            XCTAssertNil(code)
            XCTAssertEqual(body, "upstream timeout")
        }
        MockURLProtocol.enqueue(status: 500, body: "")
        do {
            _ = try await client.kms.listKeys()
            XCTFail("500 accepted")
        } catch QnsiError.api(let message, let status, let code, let body) {
            XCTAssertEqual(message, "HTTP 500")
            XCTAssertEqual(status, 500)
            XCTAssertNil(code)
            XCTAssertNil(body)
        }
        MockURLProtocol.enqueue(status: 409, body: "{\"error\":\"conflict\"}")
        do {
            _ = try await client.kms.listKeys()
            XCTFail("409 accepted")
        } catch QnsiError.api(let message, _, let code, _) {
            XCTAssertEqual(message, "conflict")
            XCTAssertNil(code)
        }
        MockURLProtocol.enqueue(status: 400, body: "[1]")
        do {
            _ = try await client.kms.listKeys()
            XCTFail("400 accepted")
        } catch QnsiError.api(let message, _, _, let body) {
            XCTAssertEqual(message, "[1]", "a non-object JSON error body is surfaced verbatim")
            XCTAssertEqual(body, "[1]")
        }
        MockURLProtocol.enqueue(status: 200, body: "")
        let empty = try await client.kms.listKeys()
        XCTAssertEqual(empty, .object([:]))
    }

    // MARK: Session transport

    func testSessionTransportBodilessWritesAndEmptyResponses() async throws {
        let client = try mockedClient()
        MockURLProtocol.enqueue(status: 200, body: "")
        let empty = try await client.transport.requestJsonSession(
            "post", "/auth/ping", bearer: "jwt", tenantId: "t-1", options: RequestOptions(idempotencyKey: "ping-1", query: ["a": "b"])
        )
        XCTAssertEqual(empty, .object([:]))
        MockURLProtocol.enqueue(status: 204, body: "{\"ignored\":true}")
        let noContent = try await client.transport.requestJsonSession("GET", "/auth/ping", bearer: nil, tenantId: nil)
        XCTAssertEqual(noContent, .object([:]), "204 never surfaces a body")
        MockURLProtocol.enqueue(status: 403, body: "{\"message\":\"forbidden\",\"code\":\"FORBIDDEN\"}")
        do {
            _ = try await client.transport.requestJsonSession("GET", "/auth/ping", bearer: nil, tenantId: nil)
            XCTFail("403 accepted")
        } catch QnsiError.api(let message, let status, let code, _) {
            XCTAssertEqual(message, "forbidden")
            XCTAssertEqual(status, 403)
            XCTAssertEqual(code, "FORBIDDEN")
        }
        let recorded = MockURLProtocol.takeRecorded()
        XCTAssertEqual(recorded.count, 3)
        XCTAssertEqual(recorded[0].method, "POST")
        XCTAssertEqual(recorded[0].url, "https://mock.qnsi.test/auth/ping?a=b")
        XCTAssertTrue(recorded[0].body.isEmpty)
        XCTAssertEqual(recorded[0].headers["Content-Type"], "application/json")
        XCTAssertEqual(recorded[0].headers["Authorization"], "Bearer jwt")
        XCTAssertEqual(recorded[0].headers["x-qnsi-tenant-id"], "t-1")
        XCTAssertEqual(recorded[0].headers["idempotency-key"], "ping-1")
        XCTAssertEqual(recorded[1].method, "GET")
        XCTAssertNil(recorded[1].headers["Content-Type"])
        XCTAssertNil(recorded[1].headers["Authorization"])
    }

    // MARK: URL building

    func testBuildUrlAppendsToExistingQueryAndEncodesEveryNonUnreservedByte() {
        XCTAssertEqual(
            Transport.buildUrl(base: "https://h", path: "/p?x=1", query: ["k": "v"]),
            "https://h/p?x=1&k=v"
        )
        XCTAssertEqual(Transport.buildUrl(base: "https://h", path: "/p", query: [:]), "https://h/p")
        XCTAssertEqual(Transport.buildUrl(base: "https://h", path: "/p", query: ["only": nil]), "https://h/p")
        XCTAssertEqual(
            Transport.buildUrl(base: "https://h", path: "/p", query: ["z": "\u{e9}/+", "a": "A-z_0.9~"]),
            "https://h/p?a=A-z_0.9~&z=%C3%A9%2F%2B"
        )
        XCTAssertEqual(percentEncodeUnreserved(""), "")
        XCTAssertEqual(percentEncodeUnreserved("\u{1F600} %"), "%F0%9F%98%80%20%25")
    }

    // MARK: Error taxonomy

    func testErrorDescriptionsAndStatusCodes() {
        let cases: [(QnsiError, String, Int?)] = [
            (.network(method: "GET", url: "https://h/p", underlying: "offline"), "qnsi: network error calling GET https://h/p: offline", nil),
            (.auth(message: "bad key", code: "INVALID_API_KEY"), "qnsi: auth error (INVALID_API_KEY): bad key", nil),
            (.auth(message: "bad key", code: nil), "qnsi: auth error: bad key", nil),
            (.api(message: "nope", statusCode: 404, code: "NOT_FOUND", body: "{}"), "qnsi: api error 404 NOT_FOUND: nope", 404),
            (.api(message: "nope", statusCode: 500, code: nil, body: nil), "qnsi: api error 500: nope", 500),
            (.webhook(message: "signature mismatch"), "qnsi: webhook error: signature mismatch", nil),
            (.devicePqc(message: "unavailable"), "qnsi: device pqc error: unavailable", nil),
        ]
        for (error, description, status) in cases {
            XCTAssertEqual(error.description, description)
            XCTAssertEqual(error.statusCode, status)
        }
    }

    // MARK: JSON

    func testJsonAccessorsReturnNilForOtherKinds() {
        let values: [JSONValue] = [.null, .bool(true), .number(1.5), .string("s"), .array([.null]), .object(["k": .null])]
        for value in values {
            XCTAssertEqual(value.stringValue != nil, value == .string("s"))
            XCTAssertEqual(value.numberValue != nil, value == .number(1.5))
            XCTAssertEqual(value.boolValue != nil, value == .bool(true))
            XCTAssertEqual(value.arrayValue != nil, value == .array([.null]))
            XCTAssertEqual(value.objectValue != nil, value == .object(["k": .null]))
            XCTAssertEqual(value["k"] != nil, value == .object(["k": .null]))
        }
        XCTAssertEqual(JSONValue.array([.number(1)]).arrayValue, [.number(1)])
    }

    func testJsonSerializationRoundTripsEveryKind() throws {
        let value: JSONValue = .object([
            "null": .null, "true": .bool(true), "false": .bool(false),
            "int": .number(42), "negative": .number(-7), "fraction": .number(1.25),
            "huge": .number(1e300), "tiny": .number(-1e300), "text": .string("t\u{e9}xt"),
            "list": .array([.number(1), .string("two"), .array([]), .object([:])]),
        ])
        let data = try value.serialized()
        let text = try XCTUnwrap(String(data: data, encoding: .utf8))
        XCTAssertTrue(text.contains("\"int\":42"), "integral doubles serialize as integers: \(text)")
        XCTAssertTrue(text.contains("\"fraction\":1.25"), text)
        XCTAssertTrue(text.contains("\"null\":null"), text)
        XCTAssertEqual(JSONValue.parse(data), value)
        XCTAssertEqual(try JSONValue.string("fragment").serialized(), Data("\"fragment\"".utf8))
        XCTAssertNil(JSONValue.parse(Data("{".utf8)))
    }

    func testFoundationTreeConversionMapsUnsupportedTypesToNull() {
        XCTAssertEqual(JSONValue.from(any: NSNull()), .null)
        XCTAssertEqual(JSONValue.from(any: Date(timeIntervalSince1970: 0)), .null)
        XCTAssertEqual(JSONValue.from(any: Data([1])), .null)
        XCTAssertEqual(JSONValue.from(any: ["a": [NSNumber(value: true), NSNumber(value: 2)]] as [String: Any]),
                       .object(["a": .array([.bool(true), .number(2)])]))
    }

    // MARK: Operation catalog

    func testMissingOperationCatalogFailsClosed() {
        XCTAssertThrowsError(try SurfaceClient.operations(catalog: nil)) { error in
            guard case QnsiError.api(let message, let status, let code, _) = error else {
                return XCTFail("expected api error, got \(error)")
            }
            XCTAssertEqual(message, "Missing bundled operation catalog")
            XCTAssertEqual(status, 0)
            XCTAssertEqual(code, "LOCAL_OPERATION_CONTRACT")
        }
    }
}
