//! Wire contracts of every typed service client: exact method, path, query,
//! headers and body, plus error mapping, against a local server. Local
//! evidence only, not production availability evidence.
mod common;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use common::{activated_server, rejecting_server, REJECTED};
use qnsi::{access, ai, audit, billing, crypto_inventory, kms, search, storage, tenant, Client};
use serde_json::{json, Map, Value};
use wiremock::matchers::path;
use wiremock::{Mock, MockServer, Request, ResponseTemplate};

const SERVER_ERROR: &str = "qnsi: api error 500 UPSTREAM: service unavailable";

fn object(value: Value) -> Map<String, Value> {
    value.as_object().unwrap().clone()
}

fn query(pairs: &[(&'static str, &str)]) -> Vec<(&'static str, String)> {
    pairs.iter().map(|(k, v)| (*k, v.to_string())).collect()
}

/// Activated server that answers every service route with `{"ok": true}`.
async fn echo_server() -> (MockServer, Client) {
    let srv = activated_server().await;
    Mock::given(|request: &Request| request.url.path().starts_with("/proxy/"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"ok": true})))
        .with_priority(10)
        .mount(&srv)
        .await;
    let c = common::client(&srv.uri());
    (srv, c)
}

/// Activated server that answers every service route with a 500.
async fn failing_server() -> (MockServer, Client) {
    let srv = activated_server().await;
    Mock::given(|request: &Request| request.url.path().starts_with("/proxy/"))
        .respond_with(
            ResponseTemplate::new(500)
                .set_body_json(json!({"code": "UPSTREAM", "message": "service unavailable"})),
        )
        .mount(&srv)
        .await;
    let c = common::client(&srv.uri());
    (srv, c)
}

async fn respond_json(srv: &MockServer, route: &str, body: Value) {
    Mock::given(path(route))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .with_priority(1)
        .up_to_n_times(1)
        .mount(srv)
        .await;
}

/// The service requests received after activation, in order.
async fn service_requests(srv: &MockServer) -> Vec<Request> {
    srv.received_requests()
        .await
        .unwrap()
        .into_iter()
        .filter(|request| request.url.path().starts_with("/proxy/"))
        .collect()
}

/// Assert the exact method, path, query and JSON body (None = no body) of a
/// request, and the activation API key and JSON accept headers.
fn assert_request(
    request: &Request,
    http_method: &str,
    route: &str,
    query: &str,
    body: Option<Value>,
) {
    assert_eq!(request.method.as_str(), http_method, "{route}");
    assert_eq!(request.url.path(), route);
    assert_eq!(request.url.query(), Some(query), "{route}");
    assert_eq!(request.headers["authorization"], "Bearer qnsp_pqc_test");
    assert_eq!(request.headers["accept"], "application/json");
    match body {
        Some(expected) => assert_eq!(
            serde_json::from_slice::<Value>(&request.body).unwrap(),
            expected,
            "{route}"
        ),
        None => assert!(request.body.is_empty(), "{route}"),
    }
}

fn assert_idempotency(request: &Request, key: Option<&str>) {
    assert_eq!(
        request
            .headers
            .get("idempotency-key")
            .map(|value| value.to_str().unwrap()),
        key
    );
}

const T: &str = "tenantId=tenant-test";

#[tokio::test]
async fn access_client_contract() {
    let (srv, c) = echo_server().await;
    let a = c.access();
    let ok = json!({"ok": true});
    assert_eq!(
        a.create_role(
            access::CreateRoleRequest {
                name: "auditor".into(),
                description: Some("read audit".into()),
                permissions: vec!["audit:read".into()],
            },
            Some("idem-role"),
        )
        .await
        .unwrap(),
        ok
    );
    a.create_role(
        access::CreateRoleRequest {
            name: "minimal".into(),
            description: None,
            permissions: vec![],
        },
        None,
    )
    .await
    .unwrap();
    assert_eq!(a.get_role("role-1").await.unwrap(), ok);
    assert_eq!(a.list_roles(&query(&[("limit", "5")])).await.unwrap(), ok);
    a.delete_role("role-1").await.unwrap();
    assert_eq!(
        a.assign_role(
            access::AssignRoleRequest {
                role_id: "role-1".into(),
                subject_id: "user-1".into(),
                scope: Some("project:p".into()),
            },
            Some("idem-assign"),
        )
        .await
        .unwrap(),
        ok
    );
    a.revoke_role_assignment("asg-1").await.unwrap();
    assert_eq!(
        a.check_permission(access::CheckPermissionRequest {
            subject_id: "user-1".into(),
            permission: "kms:sign".into(),
            scope: None,
        })
        .await
        .unwrap(),
        ok
    );
    let r = service_requests(&srv).await;
    assert_eq!(r.len(), 8);
    let p = "/proxy/access/v1";
    assert_request(
        &r[0],
        "POST",
        &format!("{p}/roles"),
        T,
        Some(
            json!({"name":"auditor","description":"read audit","permissions":["audit:read"],"tenantId":"tenant-test"}),
        ),
    );
    assert_idempotency(&r[0], Some("idem-role"));
    assert_request(
        &r[1],
        "POST",
        &format!("{p}/roles"),
        T,
        Some(json!({"name":"minimal","permissions":[],"tenantId":"tenant-test"})),
    );
    assert_idempotency(&r[1], None);
    assert_request(&r[2], "GET", &format!("{p}/roles/role-1"), T, None);
    assert_request(
        &r[3],
        "GET",
        &format!("{p}/roles"),
        &format!("limit=5&{T}"),
        None,
    );
    assert_request(&r[4], "DELETE", &format!("{p}/roles/role-1"), T, None);
    assert_request(
        &r[5],
        "POST",
        &format!("{p}/role-assignments"),
        T,
        Some(
            json!({"roleId":"role-1","subjectId":"user-1","scope":"project:p","tenantId":"tenant-test"}),
        ),
    );
    assert_idempotency(&r[5], Some("idem-assign"));
    assert_request(
        &r[6],
        "DELETE",
        &format!("{p}/role-assignments/asg-1"),
        T,
        None,
    );
    assert_request(
        &r[7],
        "POST",
        &format!("{p}/check"),
        T,
        Some(json!({"subjectId":"user-1","permission":"kms:sign","tenantId":"tenant-test"})),
    );

    let (_srv, c) = failing_server().await;
    assert_eq!(
        c.access()
            .delete_role("role-1")
            .await
            .unwrap_err()
            .to_string(),
        SERVER_ERROR
    );
    assert_eq!(
        c.access()
            .revoke_role_assignment("asg-1")
            .await
            .unwrap_err()
            .to_string(),
        SERVER_ERROR
    );
}

#[tokio::test]
async fn ai_client_contract() {
    let (srv, c) = echo_server().await;
    let a = c.ai();
    a.register_model(
        ai::RegisterModelRequest {
            name: "classifier".into(),
            version: "1.0.0".into(),
            provider: "self-hosted".into(),
            capabilities: Some(vec!["classify".into()]),
            metadata: Some(object(json!({"owner": "ml"}))),
        },
        Some("idem-model"),
    )
    .await
    .unwrap();
    a.list_models(&query(&[("provider", "self-hosted")]))
        .await
        .unwrap();
    a.get_model("model-1").await.unwrap();
    a.update_model(
        "model-1",
        object(json!({"status": "retired"})),
        Some("idem-update"),
    )
    .await
    .unwrap();
    a.activate_model("model-1", None).await.unwrap();
    a.deploy_model(object(json!({"modelId": "model-1"})), Some("idem-deploy"))
        .await
        .unwrap();
    a.submit_workload(
        ai::SubmitWorkloadRequest {
            model_id: "model-1".into(),
            workload_type: "batch".into(),
            input_refs: Some(vec!["obj-1".into()]),
            output_bucket: Some("results".into()),
            enclave_type: Some("nitro".into()),
            metadata: None,
        },
        Some("idem-workload"),
    )
    .await
    .unwrap();
    a.get_workload("wl-1").await.unwrap();
    a.list_workloads(&query(&[("status", "running")]))
        .await
        .unwrap();
    a.cancel_workload("wl-1", Some("idem-cancel"))
        .await
        .unwrap();
    a.invoke_inference(
        ai::InferenceRequest {
            model_id: "model-1".into(),
            input: object(json!({"text": "hello"})),
            stream: false,
            metadata: None,
        },
        None,
    )
    .await
    .unwrap();
    a.invoke_inference(
        ai::InferenceRequest {
            model_id: "model-1".into(),
            input: object(json!({"text": "hello"})),
            stream: true,
            metadata: Some(object(json!({"trace": "t-1"}))),
        },
        Some("idem-infer"),
    )
    .await
    .unwrap();
    assert_eq!(
        a.register_artifact(
            ai::RegisterArtifactRequest {
                name: "weights".into(),
                hash: "sha3-256:abc".into(),
                storage_id: "obj-9".into(),
                artifact_type: Some("weights".into()),
                metadata: None,
            },
            None,
        )
        .await
        .unwrap(),
        json!({"ok": true})
    );
    let r = service_requests(&srv).await;
    assert_eq!(r.len(), 13);
    let p = "/proxy/ai/v1";
    assert_request(
        &r[0],
        "POST",
        &format!("{p}/models"),
        T,
        Some(
            json!({"name":"classifier","version":"1.0.0","provider":"self-hosted","capabilities":["classify"],"metadata":{"owner":"ml"},"tenantId":"tenant-test"}),
        ),
    );
    assert_idempotency(&r[0], Some("idem-model"));
    assert_request(
        &r[1],
        "GET",
        &format!("{p}/models"),
        &format!("provider=self-hosted&{T}"),
        None,
    );
    assert_request(&r[2], "GET", &format!("{p}/models/model-1"), T, None);
    assert_request(
        &r[3],
        "PATCH",
        &format!("{p}/models/model-1"),
        T,
        Some(json!({"status":"retired","tenantId":"tenant-test"})),
    );
    assert_idempotency(&r[3], Some("idem-update"));
    assert_request(
        &r[4],
        "POST",
        &format!("{p}/models/model-1/activate"),
        T,
        None,
    );
    assert_idempotency(&r[4], None);
    assert_request(
        &r[5],
        "POST",
        &format!("{p}/models/deploy"),
        T,
        Some(json!({"modelId":"model-1","tenantId":"tenant-test"})),
    );
    assert_request(
        &r[6],
        "POST",
        &format!("{p}/workloads"),
        T,
        Some(
            json!({"modelId":"model-1","type":"batch","inputRefs":["obj-1"],"outputBucket":"results","enclaveType":"nitro","tenantId":"tenant-test"}),
        ),
    );
    assert_request(&r[7], "GET", &format!("{p}/workloads/wl-1"), T, None);
    assert_request(
        &r[8],
        "GET",
        &format!("{p}/workloads"),
        &format!("status=running&{T}"),
        None,
    );
    assert_request(
        &r[9],
        "POST",
        &format!("{p}/workloads/wl-1/cancel"),
        T,
        None,
    );
    assert_idempotency(&r[9], Some("idem-cancel"));
    // `stream: false` is omitted from the wire body.
    assert_request(
        &r[10],
        "POST",
        &format!("{p}/inference"),
        T,
        Some(json!({"modelId":"model-1","input":{"text":"hello"},"tenantId":"tenant-test"})),
    );
    assert_request(
        &r[11],
        "POST",
        &format!("{p}/inference"),
        T,
        Some(
            json!({"modelId":"model-1","input":{"text":"hello"},"stream":true,"metadata":{"trace":"t-1"},"tenantId":"tenant-test"}),
        ),
    );
    assert_request(
        &r[12],
        "POST",
        &format!("{p}/artifacts"),
        T,
        Some(
            json!({"name":"weights","hash":"sha3-256:abc","storageId":"obj-9","type":"weights","tenantId":"tenant-test"}),
        ),
    );
}

#[tokio::test]
async fn audit_client_contract() {
    let (srv, c) = echo_server().await;
    let event = |event_type: &str, tags: Option<Vec<String>>| audit::LogEventRequest {
        event_type: event_type.into(),
        payload: object(json!({"actor": "svc"})),
        tags,
    };
    c.audit()
        .log_event(
            event("key.rotated", Some(vec!["kms".into()])),
            Some("idem-evt"),
        )
        .await
        .unwrap();
    c.audit()
        .ingest_events(vec![event("a", None), event("b", None)], Some("idem-batch"))
        .await
        .unwrap();
    c.audit()
        .list_events(&query(&[("eventType", "key.rotated")]))
        .await
        .unwrap();
    let r = service_requests(&srv).await;
    assert_eq!(r.len(), 3);
    let p = "/proxy/audit/v1";
    assert_request(
        &r[0],
        "POST",
        &format!("{p}/events"),
        T,
        Some(
            json!({"eventType":"key.rotated","payload":{"actor":"svc"},"tags":["kms"],"tenantId":"tenant-test"}),
        ),
    );
    assert_idempotency(&r[0], Some("idem-evt"));
    assert_request(
        &r[1],
        "POST",
        &format!("{p}/events/batch"),
        T,
        Some(
            json!({"events":[{"eventType":"a","payload":{"actor":"svc"}},{"eventType":"b","payload":{"actor":"svc"}}],"tenantId":"tenant-test"}),
        ),
    );
    assert_idempotency(&r[1], Some("idem-batch"));
    assert_request(
        &r[2],
        "GET",
        &format!("{p}/events"),
        &format!("eventType=key.rotated&{T}"),
        None,
    );
}

#[tokio::test]
async fn billing_client_contract() {
    let (srv, c) = echo_server().await;
    let b = c.billing();
    b.get_entitlements().await.unwrap();
    let meter = |metadata| billing::IngestMeterRequest {
        meter_id: "kms.sign".into(),
        quantity: 2.5,
        occurred_at: Some("2026-12-14T00:00:00Z".into()),
        metadata,
    };
    b.ingest_meter(
        meter(Some(object(json!({"keyId": "k"})))),
        Some("idem-meter"),
    )
    .await
    .unwrap();
    b.ingest_meters(
        vec![billing::IngestMeterRequest {
            meter_id: "vault.read".into(),
            quantity: 1.0,
            occurred_at: None,
            metadata: None,
        }],
        None,
    )
    .await
    .unwrap();
    b.list_invoices(&query(&[("status", "paid")]))
        .await
        .unwrap();
    b.get_invoice("inv-1").await.unwrap();
    assert_eq!(
        b.get_credit_balance("tenant-test").await.unwrap(),
        json!({"ok": true})
    );
    let r = service_requests(&srv).await;
    assert_eq!(r.len(), 6);
    let p = "/proxy/billing/v1";
    assert_request(
        &r[0],
        "GET",
        &format!("{p}/entitlements/resolved/tenant-test"),
        T,
        None,
    );
    assert_request(
        &r[1],
        "POST",
        &format!("{p}/meters"),
        T,
        Some(
            json!({"meterId":"kms.sign","quantity":2.5,"occurredAt":"2026-12-14T00:00:00Z","metadata":{"keyId":"k"},"tenantId":"tenant-test"}),
        ),
    );
    assert_idempotency(&r[1], Some("idem-meter"));
    assert_request(
        &r[2],
        "POST",
        &format!("{p}/meters/batch"),
        T,
        Some(json!({"meters":[{"meterId":"vault.read","quantity":1.0}],"tenantId":"tenant-test"})),
    );
    assert_request(
        &r[3],
        "GET",
        &format!("{p}/invoices"),
        &format!("status=paid&{T}"),
        None,
    );
    assert_request(&r[4], "GET", &format!("{p}/invoices/inv-1"), T, None);
    assert_request(
        &r[5],
        "GET",
        &format!("{p}/credits/balance/tenant-test"),
        T,
        None,
    );

    let srv = rejecting_server().await;
    assert_eq!(
        common::client(&srv.uri())
            .billing()
            .get_entitlements()
            .await
            .unwrap_err()
            .to_string(),
        REJECTED
    );
}

#[tokio::test]
async fn crypto_inventory_client_contract() {
    let (srv, c) = echo_server().await;
    let ci = c.crypto_inventory();
    ci.list_assets(&query(&[("algorithm", "rsa-2048")]))
        .await
        .unwrap();
    ci.get_asset("asset-1").await.unwrap();
    ci.get_asset_stats("tenant-other").await.unwrap();
    ci.get_asset_stats("").await.unwrap();
    ci.discover_assets(
        crypto_inventory::DiscoverAssetsRequest {
            targets: Some(vec!["10.0.0.0/24".into()]),
            modes: Some(vec!["tls".into()]),
            options: Some(object(json!({"depth": 2}))),
        },
        Some("idem-discover"),
    )
    .await
    .unwrap();
    ci.discover_assets(
        crypto_inventory::DiscoverAssetsRequest {
            targets: None,
            modes: None,
            options: None,
        },
        None,
    )
    .await
    .unwrap();
    ci.get_readiness_score("tenant-other").await.unwrap();
    ci.get_readiness_score("").await.unwrap();
    assert_eq!(
        ci.discover_assets_from_source("github", Some("idem-source"))
            .await
            .unwrap(),
        json!({"ok": true})
    );
    let r = service_requests(&srv).await;
    assert_eq!(r.len(), 9);
    let p = "/proxy/crypto/v1";
    assert_request(
        &r[0],
        "GET",
        &format!("{p}/assets"),
        &format!("algorithm=rsa-2048&{T}"),
        None,
    );
    assert_request(&r[1], "GET", &format!("{p}/assets/asset-1"), T, None);
    // An explicit tenant wins over the activated tenant; empty means activated.
    assert_request(
        &r[2],
        "GET",
        &format!("{p}/assets/stats"),
        "tenantId=tenant-other",
        None,
    );
    assert_request(&r[3], "GET", &format!("{p}/assets/stats"), T, None);
    assert_request(
        &r[4],
        "POST",
        &format!("{p}/assets/discover"),
        T,
        Some(
            json!({"targets":["10.0.0.0/24"],"modes":["tls"],"options":{"depth":2},"tenantId":"tenant-test"}),
        ),
    );
    assert_idempotency(&r[4], Some("idem-discover"));
    assert_request(
        &r[5],
        "POST",
        &format!("{p}/assets/discover"),
        T,
        Some(json!({"tenantId":"tenant-test"})),
    );
    assert_request(
        &r[6],
        "GET",
        &format!("{p}/readiness"),
        "tenantId=tenant-other",
        None,
    );
    assert_request(&r[7], "GET", &format!("{p}/readiness"), T, None);
    assert_request(
        &r[8],
        "POST",
        &format!("{p}/assets/discover"),
        T,
        Some(json!({"source":"github","tenantId":"tenant-test"})),
    );
    assert_idempotency(&r[8], Some("idem-source"));
}

#[tokio::test]
async fn kms_key_lifecycle_contract() {
    let (srv, c) = echo_server().await;
    let k = c.kms();
    k.create_key(
        kms::CreateKeyRequest {
            algorithm: "ml-kem-768".into(),
            ..Default::default()
        },
        None,
    )
    .await
    .unwrap();
    k.create_key(
        kms::CreateKeyRequest {
            key_id: Some("key-fixed".into()),
            algorithm: "ml-dsa-87".into(),
            key_type: Some("master".into()),
            metadata: Some(object(json!({"owner": "ops"}))),
            exportable: Some(true),
            custody_enforcement: Some("service".into()),
        },
        Some("idem-key"),
    )
    .await
    .unwrap();
    k.list_keys().await.unwrap();
    k.get_key("key-fixed").await.unwrap();
    k.rotate_key("key-fixed", Some("idem-rotate"))
        .await
        .unwrap();
    k.delete_key("key-fixed").await.unwrap();
    let r = service_requests(&srv).await;
    assert_eq!(r.len(), 6);
    let p = "/proxy/kms/v1";
    let generated: Value = serde_json::from_slice(&r[0].body).unwrap();
    let key_id = generated["keyId"].as_str().unwrap();
    assert_eq!(uuid::Uuid::parse_str(key_id).unwrap().get_version_num(), 4);
    assert_request(
        &r[0],
        "POST",
        &format!("{p}/keys"),
        T,
        Some(
            json!({"keyId":key_id,"algorithm":"ml-kem-768","keyType":"data","tenantId":"tenant-test"}),
        ),
    );
    assert_request(
        &r[1],
        "POST",
        &format!("{p}/keys"),
        T,
        Some(
            json!({"keyId":"key-fixed","algorithm":"ml-dsa-87","keyType":"master","metadata":{"owner":"ops"},"exportable":true,"custodyEnforcement":"service","tenantId":"tenant-test"}),
        ),
    );
    assert_idempotency(&r[1], Some("idem-key"));
    assert_request(&r[2], "GET", &format!("{p}/keys"), T, None);
    assert_request(&r[3], "GET", &format!("{p}/keys/key-fixed"), T, None);
    assert_request(
        &r[4],
        "POST",
        &format!("{p}/keys/key-fixed/rotate"),
        T,
        None,
    );
    assert_idempotency(&r[4], Some("idem-rotate"));
    assert_request(&r[5], "DELETE", &format!("{p}/keys/key-fixed"), T, None);
}

#[tokio::test]
async fn kms_cryptographic_operations_contract() {
    let (srv, c) = echo_server().await;
    let k = c.kms();
    let p = "/proxy/kms/v1/keys/key-1";
    respond_json(
        &srv,
        &format!("{p}/sign"),
        json!({"signature": B64.encode(b"sig")}),
    )
    .await;
    assert_eq!(
        k.sign("key-1", b"msg", Some("idem-sign")).await.unwrap(),
        b"sig"
    );
    respond_json(&srv, &format!("{p}/verify"), json!({"valid": true})).await;
    assert!(k.verify("key-1", b"msg", b"sig").await.unwrap());
    respond_json(&srv, &format!("{p}/verify"), json!({"valid": false})).await;
    assert!(!k.verify("key-1", b"msg", b"bad").await.unwrap());
    respond_json(&srv, &format!("{p}/verify"), json!({"valid": "yes"})).await;
    assert!(!k.verify("key-1", b"msg", b"bad").await.unwrap());
    respond_json(
        &srv,
        &format!("{p}/wrap"),
        json!({"wrappedKey": B64.encode(b"wrapped")}),
    )
    .await;
    assert_eq!(
        k.wrap("key-1", b"dek", Some("idem-wrap")).await.unwrap(),
        b"wrapped"
    );
    respond_json(
        &srv,
        &format!("{p}/wrap"),
        json!({"ciphertextB64": B64.encode(b"legacy")}),
    )
    .await;
    assert_eq!(k.wrap("key-1", b"dek", None).await.unwrap(), b"legacy");
    respond_json(
        &srv,
        &format!("{p}/unwrap"),
        json!({"dataKey": B64.encode(b"dek")}),
    )
    .await;
    assert_eq!(
        k.unwrap_("key-1", b"wrapped", Some("idem-unwrap"))
            .await
            .unwrap(),
        b"dek"
    );
    respond_json(
        &srv,
        &format!("{p}/unwrap"),
        json!({"plaintextB64": B64.encode(b"old")}),
    )
    .await;
    assert_eq!(k.unwrap_("key-1", b"wrapped", None).await.unwrap(), b"old");

    let r = service_requests(&srv).await;
    assert_eq!(r.len(), 8);
    assert_request(
        &r[0],
        "POST",
        &format!("{p}/sign"),
        T,
        Some(json!({"data":B64.encode(b"msg"),"tenantId":"tenant-test"})),
    );
    assert_idempotency(&r[0], Some("idem-sign"));
    assert_request(
        &r[1],
        "POST",
        &format!("{p}/verify"),
        T,
        Some(
            json!({"data":B64.encode(b"msg"),"signature":B64.encode(b"sig"),"tenantId":"tenant-test"}),
        ),
    );
    assert_request(
        &r[4],
        "POST",
        &format!("{p}/wrap"),
        T,
        Some(json!({"dataKey":B64.encode(b"dek"),"tenantId":"tenant-test"})),
    );
    assert_idempotency(&r[4], Some("idem-wrap"));
    assert_request(
        &r[6],
        "POST",
        &format!("{p}/unwrap"),
        T,
        Some(json!({"wrappedKey":B64.encode(b"wrapped"),"tenantId":"tenant-test"})),
    );
    assert_idempotency(&r[6], Some("idem-unwrap"));
}

#[tokio::test]
async fn kms_malformed_responses_are_rejected() {
    let (srv, c) = echo_server().await;
    let k = c.kms();
    let p = "/proxy/kms/v1/keys/key-1";
    // The echo response carries none of the expected fields.
    assert_eq!(
        k.sign("key-1", b"m", None).await.unwrap_err().to_string(),
        "qnsi: api error 200: kms.sign: missing signature"
    );
    assert_eq!(
        k.wrap("key-1", b"m", None).await.unwrap_err().to_string(),
        "qnsi: api error 200: kms.wrap: missing wrappedKey"
    );
    assert_eq!(
        k.unwrap_("key-1", b"m", None)
            .await
            .unwrap_err()
            .to_string(),
        "qnsi: api error 200: kms.unwrap: missing dataKey"
    );
    respond_json(&srv, &format!("{p}/sign"), json!({"signature": "%%%"})).await;
    assert_eq!(
        k.sign("key-1", b"m", None).await.unwrap_err().to_string(),
        "qnsi: api error 200: kms.sign: signature is not valid base64"
    );
    respond_json(&srv, &format!("{p}/wrap"), json!({"wrappedKey": "%%%"})).await;
    assert_eq!(
        k.wrap("key-1", b"m", None).await.unwrap_err().to_string(),
        "qnsi: api error 200: kms.wrap: wrappedKey is not valid base64"
    );
    respond_json(&srv, &format!("{p}/unwrap"), json!({"dataKey": "%%%"})).await;
    assert_eq!(
        k.unwrap_("key-1", b"m", None)
            .await
            .unwrap_err()
            .to_string(),
        "qnsi: api error 200: kms.unwrap: dataKey is not valid base64"
    );

    let (_srv, c) = failing_server().await;
    let k = c.kms();
    assert_eq!(
        k.sign("key-1", b"m", None).await.unwrap_err().to_string(),
        SERVER_ERROR
    );
    assert_eq!(
        k.verify("key-1", b"m", b"s").await.unwrap_err().to_string(),
        SERVER_ERROR
    );
    assert_eq!(
        k.wrap("key-1", b"m", None).await.unwrap_err().to_string(),
        SERVER_ERROR
    );
    assert_eq!(
        k.unwrap_("key-1", b"m", None)
            .await
            .unwrap_err()
            .to_string(),
        SERVER_ERROR
    );
    assert_eq!(
        k.delete_key("key-1").await.unwrap_err().to_string(),
        SERVER_ERROR
    );
}

#[tokio::test]
async fn search_client_contract() {
    let (srv, c) = echo_server().await;
    let s = c.search();
    s.create_index(
        search::CreateIndexRequest {
            name: "docs".into(),
            dimensions: 3,
            metric: Some("cosine".into()),
            algorithm: Some("hnsw".into()),
            metadata: Some(object(json!({"team": "ml"}))),
        },
        Some("idem-index"),
    )
    .await
    .unwrap();
    s.list_indexes().await.unwrap();
    s.upsert_vectors(
        "docs",
        vec![search::Vector {
            id: "v1".into(),
            values: vec![0.5, -1.0, 2.0],
            metadata: None,
        }],
        Some("idem-upsert"),
    )
    .await
    .unwrap();
    assert_eq!(
        s.query(
            "docs",
            search::QueryRequest {
                vector: vec![0.5, -1.0, 2.0],
                top_k: 2,
                filter: Some(object(json!({"team": "ml"}))),
            },
        )
        .await
        .unwrap(),
        json!({"ok": true})
    );
    s.delete_index("docs").await.unwrap();
    let r = service_requests(&srv).await;
    assert_eq!(r.len(), 5);
    let p = "/proxy/search/v1";
    assert_request(
        &r[0],
        "POST",
        &format!("{p}/indexes"),
        T,
        Some(
            json!({"name":"docs","dimensions":3,"metric":"cosine","algorithm":"hnsw","metadata":{"team":"ml"},"tenantId":"tenant-test"}),
        ),
    );
    assert_idempotency(&r[0], Some("idem-index"));
    assert_request(&r[1], "GET", &format!("{p}/indexes"), T, None);
    assert_request(
        &r[2],
        "POST",
        &format!("{p}/indexes/docs/vectors"),
        T,
        Some(json!({"vectors":[{"id":"v1","values":[0.5,-1.0,2.0]}],"tenantId":"tenant-test"})),
    );
    assert_idempotency(&r[2], Some("idem-upsert"));
    assert_request(
        &r[3],
        "POST",
        &format!("{p}/indexes/docs/query"),
        T,
        Some(
            json!({"vector":[0.5,-1.0,2.0],"topK":2,"filter":{"team":"ml"},"tenantId":"tenant-test"}),
        ),
    );
    assert_request(&r[4], "DELETE", &format!("{p}/indexes/docs"), T, None);

    let (_srv, c) = failing_server().await;
    assert_eq!(
        c.search()
            .delete_index("docs")
            .await
            .unwrap_err()
            .to_string(),
        SERVER_ERROR
    );
}

#[tokio::test]
async fn storage_client_contract() {
    let (srv, c) = echo_server().await;
    let s = c.storage();
    s.put_object(
        "bucket-1",
        "reports/q4.json",
        storage::PutObjectRequest {
            data_b64: B64.encode(b"{}"),
            content_type: Some("application/json".into()),
            sse_algorithm: Some("ml-kem-768".into()),
            metadata: Some(object(json!({"owner": "finance"}))),
        },
        Some("idem-put"),
    )
    .await
    .unwrap();
    let route = "/proxy/storage/v1/buckets/bucket-1/objects/reports/q4.json";
    respond_json(
        &srv,
        route,
        json!({"dataB64": B64.encode(b"{}"), "size": 2}),
    )
    .await;
    let (bytes, descriptor) = s.get_object("bucket-1", "reports/q4.json").await.unwrap();
    assert_eq!(bytes, b"{}");
    assert_eq!(descriptor["size"], 2);
    s.delete_object("bucket-1", "reports/q4.json")
        .await
        .unwrap();
    s.list_objects("bucket-1", &query(&[("prefix", "reports/")]))
        .await
        .unwrap();
    assert_eq!(s.list_buckets().await.unwrap(), json!({"ok": true}));
    let r = service_requests(&srv).await;
    assert_eq!(r.len(), 5);
    assert_request(
        &r[0],
        "PUT",
        route,
        T,
        Some(
            json!({"dataB64":B64.encode(b"{}"),"contentType":"application/json","sseAlgorithm":"ml-kem-768","metadata":{"owner":"finance"},"tenantId":"tenant-test"}),
        ),
    );
    assert_idempotency(&r[0], Some("idem-put"));
    assert_request(&r[1], "GET", route, T, None);
    assert_request(&r[2], "DELETE", route, T, None);
    assert_request(
        &r[3],
        "GET",
        "/proxy/storage/v1/buckets/bucket-1/objects",
        &format!("prefix=reports%2F&{T}"),
        None,
    );
    assert_request(&r[4], "GET", "/proxy/storage/v1/buckets", T, None);

    // The echo response has no dataB64; then an undecodable one.
    assert_eq!(
        s.get_object("bucket-1", "k").await.unwrap_err().to_string(),
        "qnsi: api error 200: storage.get_object: response missing dataB64"
    );
    respond_json(
        &srv,
        "/proxy/storage/v1/buckets/bucket-1/objects/k",
        json!({"dataB64": "%%%"}),
    )
    .await;
    assert_eq!(
        s.get_object("bucket-1", "k").await.unwrap_err().to_string(),
        "qnsi: api error 200: storage.get_object: dataB64 not valid base64"
    );

    let (_srv, c) = failing_server().await;
    assert_eq!(
        c.storage()
            .get_object("b", "k")
            .await
            .unwrap_err()
            .to_string(),
        SERVER_ERROR
    );
    assert_eq!(
        c.storage()
            .delete_object("b", "k")
            .await
            .unwrap_err()
            .to_string(),
        SERVER_ERROR
    );
}

#[tokio::test]
async fn tenant_client_contract() {
    let (srv, c) = echo_server().await;
    let t = c.tenant();
    t.create_tenant(
        tenant::CreateTenantRequest {
            name: "Acme".into(),
            slug: Some("acme".into()),
            tier: Some("enterprise".into()),
            parent_tenant_id: Some("tenant-test".into()),
            metadata: Some(object(json!({"region": "sg"}))),
        },
        Some("idem-tenant"),
    )
    .await
    .unwrap();
    t.get_tenant("tenant-2").await.unwrap();
    t.update_tenant("tenant-2", object(json!({"name": "Acme 2"})), None)
        .await
        .unwrap();
    t.list_tenants(&query(&[("status", "active")]))
        .await
        .unwrap();
    t.get_crypto_policy("tenant-2").await.unwrap();
    t.upsert_crypto_policy(
        "tenant-2",
        object(json!({"allowedKem": ["ml-kem-1024"]})),
        Some("idem-policy"),
    )
    .await
    .unwrap();
    t.get_current_health("tenant-2").await.unwrap();
    assert_eq!(
        t.get_current_quotas("tenant-2").await.unwrap(),
        json!({"ok": true})
    );
    let r = service_requests(&srv).await;
    assert_eq!(r.len(), 8);
    let p = "/proxy/tenant/v1/tenants";
    assert_request(
        &r[0],
        "POST",
        p,
        T,
        Some(
            json!({"name":"Acme","slug":"acme","tier":"enterprise","parentTenantId":"tenant-test","metadata":{"region":"sg"},"tenantId":"tenant-test"}),
        ),
    );
    assert_idempotency(&r[0], Some("idem-tenant"));
    assert_request(&r[1], "GET", &format!("{p}/tenant-2"), T, None);
    assert_request(
        &r[2],
        "PATCH",
        &format!("{p}/tenant-2"),
        T,
        Some(json!({"name":"Acme 2","tenantId":"tenant-test"})),
    );
    assert_request(&r[3], "GET", p, &format!("status=active&{T}"), None);
    assert_request(
        &r[4],
        "GET",
        &format!("{p}/tenant-2/crypto-policy"),
        T,
        None,
    );
    assert_request(
        &r[5],
        "PUT",
        &format!("{p}/tenant-2/crypto-policy"),
        T,
        Some(json!({"allowedKem":["ml-kem-1024"],"tenantId":"tenant-test"})),
    );
    assert_idempotency(&r[5], Some("idem-policy"));
    assert_request(&r[6], "GET", &format!("{p}/tenant-2/health"), T, None);
    assert_request(&r[7], "GET", &format!("{p}/tenant-2/quotas"), T, None);
}
