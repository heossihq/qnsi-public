---

title: Webhooks
version: 0.1.0
last_updated: 2026-12-13
copyright: © 2025 HEOSSI. All rights reserved.
---

# Webhooks

QNSI sends workspace events to an HTTPS endpoint you register. Every delivery is signed with
**ML-DSA-65** (FIPS 204) by the QNSI webhook signing key, and you verify it with the published
public key. Your receiver holds nothing secret: a leaked receiver configuration cannot be used
to forge deliveries.

Webhook endpoints need the **Integration Pack** or the **Security Webhooks** add-on.

## Events

| Event type                               | Sent when                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------------ |
| `tenant.tier.changed.v1`                 | The workspace's billing tier changed.                                          |
| `tenant.algorithm_policy.provisioned.v1` | The workspace's permitted PQC algorithm policy was provisioned or replaced.    |
| `crypto.compliance_policy.changed.v1`    | A crypto compliance policy was created, updated, enabled, disabled or deleted. |
| `crypto.asset.discovered.v1`             | Crypto inventory discovered a cryptographic asset.                             |
| `security.threat.detected.v1`            | Security monitoring raised a threat alert.                                     |
| `qnsi.webhook.test.v1`                   | You asked for a test delivery.                                                 |

`GET /proxy/security/v1/webhooks/event-types` returns the same list.

## Register an endpoint

```bash
curl -X POST https://api.qnsi.heossi.com/proxy/security/v1/webhooks/endpoints \
  -H "Authorization: Bearer $QNSI_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://hooks.example.com/qnsi","eventTypes":["security.threat.detected.v1"]}'
```

Registering, removing and testing endpoints needs a workspace administrator, or an API key with
the `admin:tenant` scope. A workspace can register up to 10 endpoints.

QNSI refuses a destination unless:

- it uses `https`, on port 443 or 8443, with no credentials or fragment in the URL;
- every address its host name resolves to is a public unicast address (private, loopback,
  link-local, cloud metadata, shared, documentation, multicast and reserved ranges are refused,
  including IPv4 addresses embedded in IPv6).

The destination is checked again, DNS included, before every attempt, and QNSI connects to the
address it checked. Redirects are not followed.

| Method   | Path                                                      | Purpose                                            |
| -------- | --------------------------------------------------------- | -------------------------------------------------- |
| `GET`    | `/proxy/security/v1/webhooks/endpoints`                   | List endpoints                                     |
| `POST`   | `/proxy/security/v1/webhooks/endpoints`                   | Register an endpoint                               |
| `DELETE` | `/proxy/security/v1/webhooks/endpoints/{endpointId}`      | Remove an endpoint and its deliveries              |
| `POST`   | `/proxy/security/v1/webhooks/endpoints/{endpointId}/test` | Send a signed test delivery now                    |
| `GET`    | `/proxy/security/v1/webhooks/deliveries`                  | Delivery history (`endpointId`, `limit` up to 200) |
| `GET`    | `/proxy/security/v1/webhooks/signing-keys`                | The public keys that sign deliveries               |

## What a delivery looks like

```http
POST /qnsi HTTP/1.1
Content-Type: application/json
User-Agent: QNSI-Webhooks/1.0
X-QNSI-Webhook-Id: 6f1d3c1e-6b0e-4a59-9a39-1f2a9f0d6b7e
X-QNSI-Webhook-Timestamp: 2026-12-13T09:30:00.000Z
X-QNSI-Event-Type: security.threat.detected.v1
X-QNSI-Signature-Key-Id: qnsi-webhook-2026-12
X-QNSI-Signature: ML-DSA-65=<base64 signature>

{"api_version":"2026-12-13","event_id":"...","event_type":"security.threat.detected.v1",
 "occurred_at":"...","tenant_id":"...","payload":{...}}
```

`X-QNSI-Webhook-Id` stays the same on every retry of a delivery: use it to ignore duplicates.

## Verify a delivery

The signature covers the delivery id, the timestamp and the exact body bytes:

```text
"qnsi-webhook-v1" LF X-QNSI-Webhook-Id LF X-QNSI-Webhook-Timestamp LF <raw body>
```

1. Read the raw body bytes before parsing JSON.
2. Look up the public key named by `X-QNSI-Signature-Key-Id`.
3. Rebuild the message above and verify the `ML-DSA-65=` value with ML-DSA-65 (empty context).
4. Refuse a timestamp more than 5 minutes from your clock.
5. Only then parse the body.

Node.js with [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum):

```ts
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

const PUBLIC_KEYS: Record<string, Uint8Array> = {
	"qnsi-webhook-2026-12": Buffer.from(process.env.QNSI_WEBHOOK_PUBLIC_KEY!, "base64"),
};

export function verifyQnsiDelivery(headers: Record<string, string>, rawBody: Buffer): boolean {
	const key = PUBLIC_KEYS[headers["x-qnsi-signature-key-id"]];
	const value = headers["x-qnsi-signature"] ?? "";
	if (!key || !value.startsWith("ML-DSA-65=")) return false;
	const timestamp = headers["x-qnsi-webhook-timestamp"];
	if (Math.abs(Date.now() - Date.parse(timestamp)) > 5 * 60 * 1000) return false;
	const message = Buffer.concat([
		Buffer.from(`qnsi-webhook-v1\n${headers["x-qnsi-webhook-id"]}\n${timestamp}\n`),
		rawBody,
	]);
	return ml_dsa65.verify(Buffer.from(value.slice("ML-DSA-65=".length), "base64"), message, key);
}
```

## The signing key

| Key id                 | Algorithm | SHA3-256 of the public key                                         |
| ---------------------- | --------- | ------------------------------------------------------------------ |
| `qnsi-webhook-2026-12` | ML-DSA-65 | `13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5` |

Fetch the public key once with `GET /proxy/security/v1/webhooks/signing-keys`, check its
fingerprint against the table above, and configure it in your receiver. When the key rotates, the
new key is published under a new key id before deliveries are signed with it.

## Retries

A delivery succeeds when your endpoint answers with a 2xx status within 10 seconds. Anything else
is retried after 1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours, 12 hours and 24 hours, 8
attempts in all. The delivery history shows each delivery's status, attempt count, last HTTP
status and last error. Finished deliveries are kept for 30 days.
