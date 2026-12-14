import Foundation
import XCTest
@testable import QNSI

/// Wire contract of every service sub-client: each public method is driven through the
/// REAL URLSession stack (only the socket is replaced by `MockURLProtocol`) and the exact
/// method, percent-encoded path, query, JSON body and idempotency header are asserted.
/// These live in `TransportTests` so the pre-push Swift filter runs them.
private let activatedTenant = "11111111-2222-3333-4444-555555555555"

private let tenantQuery: [String: String] = ["tenantId": activatedTenant]

private func header(_ recorded: MockURLProtocol.Recorded, _ name: String) -> String? {
    recorded.headers.first { $0.key.lowercased() == name.lowercased() }?.value
}

extension TransportTests {
    /// Script one response, run `call`, and assert the single request it sent.
    ///
    /// - `body`: the exact JSON body expected on the wire, or nil when no body may be sent.
    /// - `query`: the exact query items expected. The transport injects the activated
    ///   tenant into the query of every activated request, writes included.
    private func assertCall(
        _ method: String,
        _ path: String,
        body: JSONValue? = nil,
        query: [String: String] = tenantQuery,
        idempotencyKey: String? = nil,
        status: Int = 200,
        response: String = "{\"ok\":true}",
        file: StaticString = #filePath,
        line: UInt = #line,
        _ call: () async throws -> Void
    ) async throws {
        let before = MockURLProtocol.takeRecorded().count
        MockURLProtocol.enqueue(status: status, body: response)
        try await call()
        let recorded = MockURLProtocol.takeRecorded()
        XCTAssertEqual(recorded.count, before + 1, "exactly one request", file: file, line: line)
        let request = try XCTUnwrap(recorded.last, file: file, line: line)
        XCTAssertEqual(request.method, method, file: file, line: line)
        let components = try XCTUnwrap(URLComponents(string: request.url), file: file, line: line)
        XCTAssertEqual(components.percentEncodedPath, path, file: file, line: line)
        var items: [String: String] = [:]
        for item in components.queryItems ?? [] { items[item.name] = item.value }
        XCTAssertEqual(items, query, file: file, line: line)
        if let body {
            XCTAssertEqual(JSONValue.parse(request.body), body, file: file, line: line)
            XCTAssertEqual(header(request, "content-type"), "application/json", file: file, line: line)
        } else if ["POST", "PUT", "PATCH"].contains(method) {
            XCTAssertTrue(request.body.isEmpty, "bodiless write sends an empty body", file: file, line: line)
        } else {
            XCTAssertTrue(request.body.isEmpty, file: file, line: line)
            XCTAssertNil(header(request, "content-type"), file: file, line: line)
        }
        XCTAssertEqual(header(request, "idempotency-key"), idempotencyKey, file: file, line: line)
        XCTAssertEqual(header(request, "authorization"), "Bearer test-key", file: file, line: line)
    }

    private func activatedClient() async throws -> QnsiClient {
        let client = try mockedClient()
        MockURLProtocol.enqueue(status: 200, body: activationBody)
        try await client.ensureActivated()
        XCTAssertEqual(MockURLProtocol.takeRecorded().count, 1)
        return client
    }

    private func withTenant(_ object: [String: JSONValue]) -> JSONValue {
        var copy = object
        copy["tenantId"] = .string(activatedTenant)
        return .object(copy)
    }

    // MARK: Access

    func testAccessClientWireContract() async throws {
        let c = try await activatedClient()
        let p = "/proxy/access/v1"
        try await assertCall("POST", "\(p)/roles", body: withTenant([
            "name": .string("auditor"), "permissions": .array([.string("audit:read")]),
            "description": .string("Read audit"),
        ]), idempotencyKey: "role-1") {
            _ = try await c.access.createRole(name: "auditor", permissions: ["audit:read"], description: "Read audit", idempotencyKey: "role-1")
        }
        try await assertCall("POST", "\(p)/roles", body: withTenant([
            "name": .string("auditor"), "permissions": .array([]),
        ])) {
            _ = try await c.access.createRole(name: "auditor", permissions: [])
        }
        try await assertCall("GET", "\(p)/roles/role-1", query: tenantQuery) {
            _ = try await c.access.getRole(roleId: "role-1")
        }
        try await assertCall("GET", "\(p)/roles", query: ["tenantId": activatedTenant, "limit": "5"]) {
            _ = try await c.access.listRoles(query: ["limit": "5"])
        }
        try await assertCall("DELETE", "\(p)/roles/role-1", query: tenantQuery, status: 204, response: "") {
            try await c.access.deleteRole(roleId: "role-1")
        }
        try await assertCall("POST", "\(p)/role-assignments", body: withTenant([
            "roleId": .string("role-1"), "subjectId": .string("user-1"), "scope": .string("project-a"),
        ]), idempotencyKey: "assign-1") {
            _ = try await c.access.assignRole(roleId: "role-1", subjectId: "user-1", scope: "project-a", idempotencyKey: "assign-1")
        }
        try await assertCall("POST", "\(p)/role-assignments", body: withTenant([
            "roleId": .string("role-1"), "subjectId": .string("user-1"),
        ])) {
            _ = try await c.access.assignRole(roleId: "role-1", subjectId: "user-1")
        }
        try await assertCall("DELETE", "\(p)/role-assignments/assign-1", query: tenantQuery, status: 204, response: "") {
            try await c.access.revokeRoleAssignment(assignmentId: "assign-1")
        }
        try await assertCall("POST", "\(p)/check", body: withTenant([
            "subjectId": .string("user-1"), "permission": .string("kms:sign"), "scope": .string("project-a"),
        ]), response: "{\"allowed\":true}") {
            let verdict = try await c.access.checkPermission(subjectId: "user-1", permission: "kms:sign", scope: "project-a")
            XCTAssertEqual(verdict["allowed"]?.boolValue, true)
        }
        try await assertCall("POST", "\(p)/check", body: withTenant([
            "subjectId": .string("user-1"), "permission": .string("kms:sign"),
        ]), response: "{\"allowed\":false}") {
            let verdict = try await c.access.checkPermission(subjectId: "user-1", permission: "kms:sign")
            XCTAssertEqual(verdict["allowed"]?.boolValue, false)
        }
    }

    // MARK: AI

    func testAiClientWireContract() async throws {
        let c = try await activatedClient()
        let p = "/proxy/ai/v1"
        let meta: [String: JSONValue] = ["owner": .string("team-a")]
        try await assertCall("POST", "\(p)/models", body: withTenant([
            "name": .string("m"), "version": .string("1"), "provider": .string("local"),
            "capabilities": .array([.string("chat")]), "metadata": .object(meta),
        ]), idempotencyKey: "model-1") {
            _ = try await c.ai.registerModel(name: "m", version: "1", provider: "local", capabilities: ["chat"], metadata: meta, idempotencyKey: "model-1")
        }
        try await assertCall("POST", "\(p)/models", body: withTenant([
            "name": .string("m"), "version": .string("1"), "provider": .string("local"),
        ])) {
            _ = try await c.ai.registerModel(name: "m", version: "1", provider: "local")
        }
        try await assertCall("GET", "\(p)/models", query: ["tenantId": activatedTenant, "status": "active"]) {
            _ = try await c.ai.listModels(query: ["status": "active"])
        }
        try await assertCall("GET", "\(p)/models/model-1", query: tenantQuery) {
            _ = try await c.ai.getModel(modelId: "model-1")
        }
        try await assertCall("PATCH", "\(p)/models/model-1", body: withTenant(["description": .string("d")]), idempotencyKey: "patch-1") {
            _ = try await c.ai.updateModel(modelId: "model-1", body: ["description": .string("d")], idempotencyKey: "patch-1")
        }
        try await assertCall("POST", "\(p)/models/model-1/activate", query: tenantQuery, idempotencyKey: "act-1") {
            _ = try await c.ai.activateModel(modelId: "model-1", idempotencyKey: "act-1")
        }
        try await assertCall("POST", "\(p)/models/deploy", body: withTenant(["modelId": .string("model-1")]), idempotencyKey: "dep-1") {
            _ = try await c.ai.deployModel(body: ["modelId": .string("model-1")], idempotencyKey: "dep-1")
        }
        try await assertCall("POST", "\(p)/workloads", body: withTenant([
            "modelId": .string("model-1"), "type": .string("training"),
            "inputRefs": .array([.string("obj-1")]), "outputBucket": .string("out"),
            "enclaveType": .string("nitro"), "metadata": .object(meta),
        ]), idempotencyKey: "wl-1") {
            _ = try await c.ai.submitWorkload(modelId: "model-1", type: "training", inputRefs: ["obj-1"], outputBucket: "out", enclaveType: "nitro", metadata: meta, idempotencyKey: "wl-1")
        }
        try await assertCall("POST", "\(p)/workloads", body: withTenant([
            "modelId": .string("model-1"), "type": .string("inference-batch"),
        ])) {
            _ = try await c.ai.submitWorkload(modelId: "model-1", type: "inference-batch")
        }
        try await assertCall("GET", "\(p)/workloads/wl-1", query: tenantQuery) {
            _ = try await c.ai.getWorkload(workloadId: "wl-1")
        }
        try await assertCall("GET", "\(p)/workloads", query: ["tenantId": activatedTenant, "state": "running"]) {
            _ = try await c.ai.listWorkloads(query: ["state": "running"])
        }
        try await assertCall("POST", "\(p)/workloads/wl-1/cancel", query: tenantQuery, idempotencyKey: "cancel-1") {
            _ = try await c.ai.cancelWorkload(workloadId: "wl-1", idempotencyKey: "cancel-1")
        }
        try await assertCall("POST", "\(p)/inference", body: withTenant([
            "modelId": .string("model-1"), "input": .object(["prompt": .string("hi")]),
            "stream": .bool(false), "metadata": .object(meta),
        ]), idempotencyKey: "inf-1") {
            _ = try await c.ai.invokeInference(modelId: "model-1", input: ["prompt": .string("hi")], stream: false, metadata: meta, idempotencyKey: "inf-1")
        }
        try await assertCall("POST", "\(p)/inference", body: withTenant([
            "modelId": .string("model-1"), "input": .object([:]),
        ])) {
            _ = try await c.ai.invokeInference(modelId: "model-1", input: [:])
        }
        try await assertCall("POST", "\(p)/artifacts", body: withTenant([
            "name": .string("weights"), "hash": .string("sha3-256:00"), "storageId": .string("obj-1"),
            "type": .string("model"), "metadata": .object(meta),
        ]), idempotencyKey: "art-1") {
            _ = try await c.ai.registerArtifact(name: "weights", hash: "sha3-256:00", storageId: "obj-1", type: "model", metadata: meta, idempotencyKey: "art-1")
        }
        try await assertCall("POST", "\(p)/artifacts", body: withTenant([
            "name": .string("weights"), "hash": .string("sha3-256:00"), "storageId": .string("obj-1"),
        ])) {
            _ = try await c.ai.registerArtifact(name: "weights", hash: "sha3-256:00", storageId: "obj-1")
        }
    }

    // MARK: Audit

    func testAuditClientWireContract() async throws {
        let c = try await activatedClient()
        let p = "/proxy/audit/v1"
        let tagged = LogEventRequest(eventType: "login", payload: ["ip": .string("192.0.2.1")], tags: ["auth"])
        let plain = LogEventRequest(eventType: "logout", payload: [:])
        let taggedJson: JSONValue = .object([
            "eventType": .string("login"), "payload": .object(["ip": .string("192.0.2.1")]),
            "tags": .array([.string("auth")]),
        ])
        let plainJson: JSONValue = .object(["eventType": .string("logout"), "payload": .object([:])])
        try await assertCall("POST", "\(p)/events", body: withTenant(taggedJson.objectValue!), idempotencyKey: "ev-1") {
            _ = try await c.audit.logEvent(tagged, idempotencyKey: "ev-1")
        }
        try await assertCall("POST", "\(p)/events", body: withTenant(plainJson.objectValue!)) {
            _ = try await c.audit.logEvent(plain)
        }
        try await assertCall("POST", "\(p)/events/batch", body: withTenant(["events": .array([taggedJson, plainJson])]), idempotencyKey: "batch-1") {
            _ = try await c.audit.ingestEvents([tagged, plain], idempotencyKey: "batch-1")
        }
        try await assertCall("GET", "\(p)/events", query: ["tenantId": activatedTenant, "limit": "10"]) {
            _ = try await c.audit.listEvents(query: ["limit": "10", "cursor": nil])
        }
    }

    // MARK: Billing

    func testBillingClientWireContract() async throws {
        let c = try await activatedClient()
        let p = "/proxy/billing/v1"
        let full = IngestMeterRequest(meterId: "api-calls", quantity: 2.5, occurredAt: "2026-12-14T00:00:00Z", metadata: ["src": .string("sdk")])
        let minimal = IngestMeterRequest(meterId: "api-calls", quantity: 3)
        let fullJson: JSONValue = .object([
            "meterId": .string("api-calls"), "quantity": .number(2.5),
            "occurredAt": .string("2026-12-14T00:00:00Z"), "metadata": .object(["src": .string("sdk")]),
        ])
        let minimalJson: JSONValue = .object(["meterId": .string("api-calls"), "quantity": .number(3)])
        try await assertCall("GET", "\(p)/entitlements", query: tenantQuery) {
            _ = try await c.billing.getEntitlements()
        }
        try await assertCall("POST", "\(p)/meters", body: withTenant(fullJson.objectValue!), idempotencyKey: "m-1") {
            _ = try await c.billing.ingestMeter(full, idempotencyKey: "m-1")
        }
        try await assertCall("POST", "\(p)/meters", body: withTenant(minimalJson.objectValue!)) {
            _ = try await c.billing.ingestMeter(minimal)
        }
        try await assertCall("POST", "\(p)/meters/batch", body: withTenant(["meters": .array([fullJson, minimalJson])]), idempotencyKey: "mb-1") {
            _ = try await c.billing.ingestMeters([full, minimal], idempotencyKey: "mb-1")
        }
        try await assertCall("GET", "\(p)/invoices", query: ["tenantId": activatedTenant, "status": "open"]) {
            _ = try await c.billing.listInvoices(query: ["status": "open"])
        }
        try await assertCall("GET", "\(p)/invoices/inv-1", query: tenantQuery) {
            _ = try await c.billing.getInvoice(invoiceId: "inv-1")
        }
        try await assertCall("GET", "\(p)/credits/balance/\(activatedTenant)", query: tenantQuery) {
            _ = try await c.billing.getCreditBalance(tenantId: activatedTenant)
        }
    }

    // MARK: Crypto inventory

    func testCryptoInventoryClientWireContract() async throws {
        let c = try await activatedClient()
        let p = "/proxy/crypto/v1"
        try await assertCall("GET", "\(p)/assets", query: ["tenantId": activatedTenant, "type": "certificate"]) {
            _ = try await c.cryptoInventory.listAssets(query: ["type": "certificate"])
        }
        try await assertCall("GET", "\(p)/assets/asset-1", query: tenantQuery) {
            _ = try await c.cryptoInventory.getAsset(assetId: "asset-1")
        }
        try await assertCall("POST", "\(p)/assets/discover", body: withTenant([
            "targets": .array([.string("10.0.0.0/24")]), "modes": .array([.string("tls")]),
            "options": .object(["depth": .number(2)]),
        ]), idempotencyKey: "disc-1") {
            _ = try await c.cryptoInventory.discoverAssets(targets: ["10.0.0.0/24"], modes: ["tls"], options: ["depth": .number(2)], idempotencyKey: "disc-1")
        }
        try await assertCall("POST", "\(p)/assets/discover", body: withTenant([:])) {
            _ = try await c.cryptoInventory.discoverAssets()
        }
    }

    // MARK: KMS

    func testKmsClientWireContract() async throws {
        let c = try await activatedClient()
        let p = "/proxy/kms/v1"
        MockURLProtocol.enqueue(status: 201, body: "{\"keyId\":\"generated\"}")
        _ = try await c.kms.createKey(algorithm: "ml-kem-768", purpose: "kem")
        let created = try XCTUnwrap(MockURLProtocol.takeRecorded().last)
        let createBody = try XCTUnwrap(JSONValue.parse(created.body))
        XCTAssertEqual(createBody["metadata"], .object(["purpose": .string("kem")]))
        XCTAssertEqual(createBody["keyType"]?.stringValue, "data")
        XCTAssertEqual(createBody["algorithm"]?.stringValue, "ml-kem-768")
        XCTAssertNil(createBody["exportable"])
        XCTAssertNil(createBody["custodyEnforcement"])
        let keyId = try XCTUnwrap(createBody["keyId"]?.stringValue)
        XCTAssertEqual(UUID(uuidString: keyId)?.uuidString.lowercased(), keyId)

        try await assertCall("GET", "\(p)/keys/k1", response: "{\"keyId\":\"k1\"}") {
            let key = try await c.kms.getKey(keyId: "k1")
            XCTAssertEqual(key["keyId"]?.stringValue, "k1")
        }
        try await assertCall("POST", "\(p)/keys/k1/rotate", query: tenantQuery, idempotencyKey: "rot-1") {
            _ = try await c.kms.rotateKey(keyId: "k1", idempotencyKey: "rot-1")
        }
        try await assertCall("DELETE", "\(p)/keys/k1", query: tenantQuery, status: 204, response: "") {
            let deleted = try await c.kms.deleteKey(keyId: "k1")
            XCTAssertEqual(deleted, .object([:]), "204 maps to an empty object")
        }
        let plaintext = Data("data-key".utf8)
        let wrapped = Data("wrapped".utf8)
        try await assertCall("POST", "\(p)/keys/k1/wrap", body: withTenant(["dataKey": .string(plaintext.base64EncodedString())]),
                             idempotencyKey: "wrap-1", response: "{\"wrappedKey\":\"\(wrapped.base64EncodedString())\"}") {
            let result = try await c.kms.wrap(keyId: "k1", plaintext: plaintext, idempotencyKey: "wrap-1")
            XCTAssertEqual(result, wrapped)
        }
        try await assertCall("POST", "\(p)/keys/k1/unwrap", body: withTenant(["wrappedKey": .string(wrapped.base64EncodedString())]),
                             idempotencyKey: "unwrap-1", response: "{\"dataKey\":\"\(plaintext.base64EncodedString())\"}") {
            let result = try await c.kms.unwrap(keyId: "k1", ciphertext: wrapped, idempotencyKey: "unwrap-1")
            XCTAssertEqual(result, plaintext)
        }
        MockURLProtocol.enqueue(status: 200, body: "{\"valid\":false}")
        let rejected = try await c.kms.verify(keyId: "k1", data: plaintext, signature: wrapped)
        XCTAssertFalse(rejected)
        MockURLProtocol.enqueue(status: 200, body: "{}")
        let absent = try await c.kms.verify(keyId: "k1", data: plaintext, signature: wrapped)
        XCTAssertFalse(absent, "a missing verdict is never reported as valid")

        for (response, reason) in [("{}", "response missing wrappedKey"), ("{\"wrappedKey\":\"not base64!\"}", "wrappedKey is not valid base64")] {
            MockURLProtocol.enqueue(status: 200, body: response)
            do {
                _ = try await c.kms.wrap(keyId: "k1", plaintext: plaintext)
                XCTFail("malformed wrap response accepted")
            } catch QnsiError.api(let message, let status, _, _) {
                XCTAssertEqual(message, "kms.wrap: \(reason)")
                XCTAssertEqual(status, 200)
            }
        }
    }

    // MARK: Search

    func testSearchClientWireContract() async throws {
        let c = try await activatedClient()
        let p = "/proxy/search/v1"
        try await assertCall("POST", "\(p)/indexes", body: withTenant([
            "name": .string("docs"), "dimensions": .number(3), "metric": .string("cosine"),
            "algorithm": .string("hnsw"), "metadata": .object(["owner": .string("a")]),
        ]), idempotencyKey: "idx-1") {
            _ = try await c.search.createIndex(name: "docs", dimensions: 3, metric: "cosine", algorithm: "hnsw", metadata: ["owner": .string("a")], idempotencyKey: "idx-1")
        }
        try await assertCall("POST", "\(p)/indexes", body: withTenant(["name": .string("docs"), "dimensions": .number(3)])) {
            _ = try await c.search.createIndex(name: "docs", dimensions: 3)
        }
        try await assertCall("GET", "\(p)/indexes", query: tenantQuery) {
            _ = try await c.search.listIndexes()
        }
        try await assertCall("DELETE", "\(p)/indexes/docs", query: tenantQuery, status: 204, response: "") {
            try await c.search.deleteIndex(indexName: "docs")
        }
        try await assertCall("POST", "\(p)/indexes/docs/vectors", body: withTenant(["vectors": .array([
            .object(["id": .string("v1"), "values": .array([.number(0.5), .number(1)]), "metadata": .object(["k": .string("v")])]),
            .object(["id": .string("v2"), "values": .array([])]),
        ])]), idempotencyKey: "up-1") {
            _ = try await c.search.upsertVectors(indexName: "docs", vectors: [
                Vector(id: "v1", values: [0.5, 1], metadata: ["k": .string("v")]),
                Vector(id: "v2", values: []),
            ], idempotencyKey: "up-1")
        }
        try await assertCall("POST", "\(p)/indexes/docs/query", body: withTenant([
            "vector": .array([.number(0.5)]), "topK": .number(4), "filter": .object(["k": .string("v")]),
        ])) {
            _ = try await c.search.query(indexName: "docs", vector: [0.5], topK: 4, filter: ["k": .string("v")])
        }
        try await assertCall("POST", "\(p)/indexes/docs/query", body: withTenant(["vector": .array([.number(0.5)]), "topK": .number(4)])) {
            _ = try await c.search.query(indexName: "docs", vector: [0.5], topK: 4)
        }
    }

    // MARK: Storage

    func testStorageClientWireContract() async throws {
        let c = try await activatedClient()
        let p = "/proxy/storage/v1"
        let bytes = Data("object-bytes".utf8)
        try await assertCall("PUT", "\(p)/buckets/b1/objects/o1", body: withTenant([
            "dataB64": .string(bytes.base64EncodedString()), "contentType": .string("text/plain"),
            "sseAlgorithm": .string("ml-kem-768"), "metadata": .object(["k": .string("v")]),
        ]), idempotencyKey: "put-1") {
            _ = try await c.storage.putObject(bucket: "b1", key: "o1", data: bytes, contentType: "text/plain", sseAlgorithm: "ml-kem-768", metadata: ["k": .string("v")], idempotencyKey: "put-1")
        }
        try await assertCall("PUT", "\(p)/buckets/b1/objects/o1", body: withTenant(["dataB64": .string(bytes.base64EncodedString())])) {
            _ = try await c.storage.putObject(bucket: "b1", key: "o1", data: bytes)
        }
        let descriptor = "{\"dataB64\":\"\(bytes.base64EncodedString())\",\"size\":12}"
        try await assertCall("GET", "\(p)/buckets/b1/objects/o1", query: tenantQuery, response: descriptor) {
            let object = try await c.storage.getObject(bucket: "b1", key: "o1")
            XCTAssertEqual(object.data, bytes)
            XCTAssertEqual(object.descriptor["size"]?.numberValue, 12)
        }
        for (response, reason) in [("{\"size\":1}", "response missing dataB64"), ("{\"dataB64\":\"not base64!\"}", "dataB64 is not valid base64")] {
            MockURLProtocol.enqueue(status: 200, body: response)
            do {
                _ = try await c.storage.getObject(bucket: "b1", key: "o1")
                XCTFail("malformed object descriptor accepted")
            } catch QnsiError.api(let message, let status, _, _) {
                XCTAssertEqual(message, "storage.getObject: \(reason)")
                XCTAssertEqual(status, 200)
            }
        }
        try await assertCall("DELETE", "\(p)/buckets/b1/objects/o1", query: tenantQuery, status: 204, response: "") {
            try await c.storage.deleteObject(bucket: "b1", key: "o1")
        }
        try await assertCall("GET", "\(p)/buckets/b1/objects", query: ["tenantId": activatedTenant, "prefix": "logs/"]) {
            _ = try await c.storage.listObjects(bucket: "b1", query: ["prefix": "logs/"])
        }
    }

    // MARK: Tenant

    func testTenantClientWireContract() async throws {
        let c = try await activatedClient()
        let p = "/proxy/tenant/v1"
        try await assertCall("POST", "\(p)/tenants", body: .object([
            "name": .string("Child"), "slug": .string("child"), "tier": .string("free"),
            "parentTenantId": .string("parent-1"), "metadata": .object(["k": .string("v")]),
            "tenantId": .string(activatedTenant),
        ]), idempotencyKey: "ten-1") {
            _ = try await c.tenant.createTenant(name: "Child", slug: "child", tier: "free", parentTenantId: "parent-1", metadata: ["k": .string("v")], idempotencyKey: "ten-1")
        }
        try await assertCall("POST", "\(p)/tenants", body: withTenant(["name": .string("Child")])) {
            _ = try await c.tenant.createTenant(name: "Child")
        }
        try await assertCall("GET", "\(p)/tenants/t-1", query: tenantQuery) {
            _ = try await c.tenant.getTenant(tenantId: "t-1")
        }
        try await assertCall("PATCH", "\(p)/tenants/t-1", body: withTenant(["name": .string("Renamed")]), idempotencyKey: "upd-1") {
            _ = try await c.tenant.updateTenant(tenantId: "t-1", body: ["name": .string("Renamed")], idempotencyKey: "upd-1")
        }
        try await assertCall("GET", "\(p)/tenants", query: ["tenantId": activatedTenant, "page": "2"]) {
            _ = try await c.tenant.listTenants(query: ["page": "2"])
        }
        try await assertCall("GET", "\(p)/tenants/t-1/crypto-policy", query: tenantQuery) {
            _ = try await c.tenant.getCryptoPolicy(tenantId: "t-1")
        }
        try await assertCall("PUT", "\(p)/tenants/t-1/crypto-policy", body: withTenant(["tier": .string("strict")]), idempotencyKey: "pol-1") {
            _ = try await c.tenant.upsertCryptoPolicy(tenantId: "t-1", body: ["tier": .string("strict")], idempotencyKey: "pol-1")
        }
        try await assertCall("GET", "\(p)/tenants/t-1/health", query: tenantQuery) {
            _ = try await c.tenant.getCurrentHealth(tenantId: "t-1")
        }
        try await assertCall("GET", "\(p)/tenants/t-1/quotas", query: tenantQuery) {
            _ = try await c.tenant.getCurrentQuotas(tenantId: "t-1")
        }
    }

    // MARK: Vault

    func testVaultSecretWireContract() async throws {
        let c = try await activatedClient()
        let p = "/proxy/vault/v1"
        try await assertCall("POST", "\(p)/secrets", body: withTenant([
            "name": .string("db"), "payload": .string("cGF5bG9hZA=="),
            "metadata": .object(["algorithm": .string("ml-kem-768"), "env": .string("prod")]),
        ]), idempotencyKey: "sec-1") {
            _ = try await c.vault.createSecret(name: "db", payloadB64: "cGF5bG9hZA==", algorithm: "ml-kem-768", metadata: ["env": .string("prod")], idempotencyKey: "sec-1")
        }
        try await assertCall("GET", "\(p)/secrets/a%2Fb%20c", query: tenantQuery) {
            _ = try await c.vault.getSecret(secretId: "a/b c")
        }
        try await assertCall("GET", "\(p)/secrets/s-1/versions/3", query: tenantQuery) {
            _ = try await c.vault.getSecretVersion(secretId: "s-1", version: 3)
        }
        try await assertCall("POST", "\(p)/secrets/s-1/rotate", body: withTenant([
            "newPayload": .string("bmV3"), "metadata": .object(["algorithm": .string("ml-kem-1024")]),
        ]), idempotencyKey: "rot-1") {
            _ = try await c.vault.rotateSecret(secretId: "s-1", payloadB64: "bmV3", algorithm: "ml-kem-1024", idempotencyKey: "rot-1")
        }
        try await assertCall("POST", "\(p)/secrets/s-1/rotate", body: withTenant(["newPayload": .string("bmV3")])) {
            _ = try await c.vault.rotateSecret(secretId: "s-1", payloadB64: "bmV3")
        }
        try await assertCall("DELETE", "\(p)/secrets/s-1", query: tenantQuery) {
            _ = try await c.vault.deleteSecret(secretId: "s-1")
        }
        try await assertCall("GET", "\(p)/secrets/s-1/versions", query: tenantQuery) {
            _ = try await c.vault.listSecretVersions(secretId: "s-1")
        }
        try await assertCall("GET", "\(p)/dynamic-secrets/stats", response: "{\"activeLeases\":2}") {
            let stats = try await c.vault.getDynamicSecretStats()
            XCTAssertEqual(stats["activeLeases"]?.numberValue, 2)
        }
    }

    // MARK: Auth (session-authenticated)

    func testAuthClientSessionLifecycleWireContract() async throws {
        let client = try mockedClient()
        // Without a session: refresh succeeds on the wire but caches nothing.
        MockURLProtocol.enqueue(status: 200, body: "{\"accessToken\":\"jwt-orphan\"}")
        _ = try await client.auth.refreshToken("r-0")
        XCTAssertNil(client.auth.session())
        // A login response without an access token establishes no session.
        MockURLProtocol.enqueue(status: 200, body: "{\"mfaRequired\":true}")
        let pending = try await client.auth.login(email: "e@x.io", password: "pw", tenantId: "t-1")
        XCTAssertEqual(pending["mfaRequired"]?.boolValue, true)
        XCTAssertNil(client.auth.session())
        // Bare-string tokens.
        MockURLProtocol.enqueue(status: 200, body: "{\"accessToken\":\"jwt-1\",\"refreshToken\":\"r-1\"}")
        try await client.auth.login(email: "e@x.io", password: "pw", tenantId: "t-1")
        XCTAssertEqual(client.auth.session(), AuthClient.Session(accessToken: "jwt-1", refreshToken: "r-1", tenantId: "t-1"))
        // Refresh without a new refresh token keeps the current one.
        MockURLProtocol.enqueue(status: 200, body: "{\"accessToken\":{\"token\":\"jwt-2\"}}")
        try await client.auth.refreshToken("r-1")
        XCTAssertEqual(client.auth.session(), AuthClient.Session(accessToken: "jwt-2", refreshToken: "r-1", tenantId: "t-1"))
        // Refresh with a rotated refresh token replaces it.
        MockURLProtocol.enqueue(status: 200, body: "{\"accessToken\":\"jwt-3\",\"refreshToken\":{\"token\":\"r-2\"}}")
        try await client.auth.refreshToken("r-1")
        XCTAssertEqual(client.auth.session(), AuthClient.Session(accessToken: "jwt-3", refreshToken: "r-2", tenantId: "t-1"))
        // A refresh response without an access token leaves the session unchanged.
        MockURLProtocol.enqueue(status: 200, body: "{}")
        try await client.auth.refreshToken("r-2")
        XCTAssertEqual(client.auth.session()?.accessToken, "jwt-3")

        MockURLProtocol.enqueue(status: 204, body: "")
        try await client.auth.revoke(refreshToken: "r-2")
        MockURLProtocol.enqueue(status: 200, body: "{\"challengeId\":\"c-1\"}")
        let challenge = try await client.auth.mfaChallenge(body: ["method": .string("totp")])
        XCTAssertEqual(challenge["challengeId"]?.stringValue, "c-1")
        MockURLProtocol.enqueue(status: 200, body: "{\"verified\":true}")
        _ = try await client.auth.mfaVerify(body: ["challengeId": .string("c-1"), "code": .string("123456")])
        MockURLProtocol.enqueue(status: 200, body: "{\"score\":0.1}")
        _ = try await client.auth.evaluateRisk(body: ["ip": .string("192.0.2.1")])

        let recorded = MockURLProtocol.takeRecorded()
        XCTAssertEqual(recorded.count, 10)
        for index in 0..<6 {
            XCTAssertNil(header(recorded[index], "authorization"), "login/refresh carry no session")
            XCTAssertNil(header(recorded[index], "x-qnsi-tenant-id"))
        }
        XCTAssertEqual(URLComponents(string: recorded[0].url)?.path, "/edge/auth/token/refresh")
        XCTAssertEqual(JSONValue.parse(recorded[0].body), .object(["refreshToken": .string("r-0")]))
        XCTAssertEqual(JSONValue.parse(recorded[1].body), .object([
            "email": .string("e@x.io"), "password": .string("pw"), "tenantId": .string("t-1"),
        ]))
        let sessionCalls: [(String, JSONValue, String)] = [
            ("/auth/token/revoke", .object(["token": .string("r-2")]), "jwt-3"),
            ("/auth/mfa/challenge", .object(["method": .string("totp")]), "jwt-3"),
            ("/auth/mfa/verify", .object(["challengeId": .string("c-1"), "code": .string("123456")]), "jwt-3"),
            ("/auth/risk/evaluate", .object(["ip": .string("192.0.2.1")]), "jwt-3"),
        ]
        for (offset, expected) in sessionCalls.enumerated() {
            let request = recorded[6 + offset]
            XCTAssertEqual(request.method, "POST")
            XCTAssertEqual(URLComponents(string: request.url)?.path, expected.0)
            XCTAssertEqual(JSONValue.parse(request.body), expected.1)
            XCTAssertEqual(header(request, "authorization"), "Bearer \(expected.2)")
            XCTAssertEqual(header(request, "x-qnsi-tenant-id"), "t-1")
        }
    }

    func testAuthPostLoginOperationsRequireSessionBeforeAnyRequest() async throws {
        let client = try mockedClient()
        let operations: [() async throws -> Void] = [
            { try await client.auth.revoke(refreshToken: "r") },
            { _ = try await client.auth.mfaChallenge(body: [:]) },
            { _ = try await client.auth.mfaVerify(body: [:]) },
            { _ = try await client.auth.evaluateRisk(body: [:]) },
        ]
        for operation in operations {
            do {
                try await operation()
                XCTFail("post-login operation ran without a session")
            } catch QnsiError.auth(_, let code) {
                XCTAssertEqual(code, "NO_SESSION")
            }
        }
        XCTAssertTrue(MockURLProtocol.takeRecorded().isEmpty)
    }
}
