# qnsi - Go SDK for QNSI

Go client for QNSI with service convenience APIs, optional local PQC primitives
through liboqs, and webhook verification. Language SDKs are independently versioned;
complete wire-schema parity and production acceptance require separate evidence.

> **Free tier available.** Free-forever account at <https://platform.qnsi.heossi.com/sign-in> - 60-second signup, no credit card. Includes 10 GB PQC storage, 50 000 API calls/month, 20 KMS keys, 25 vault secrets.

## Manifest operation access

`qnsi.Operations()` returns a fresh bundled catalog of 971 manifest declarations
across 15 services. `client.CallOperation(ctx, operationID, pathParameters, body,
query, idempotencyKey)` uses shared activation, tenant binding and retry. Path
parameters are encoded, and missing or dot-segment parameters fail before HTTP.
Existing service methods and `Do` remain available.

Catalog presence is not typed payload-schema parity, live availability or an
authentication grant. Backend schemas, permissions and authentication modes
still apply. Publication, full-source coverage and production acceptance of
these additions are **NOT VERIFIED**.

## Install

```bash
go get github.com/heossihq/qnsi-public/sdks/go/qnsi@latest
```

The base module pulls in only the standard library (`net/http`, `crypto/mldsa`, etc.) plus its tests. The optional `qnsi/crypto` subpackage links against [`liboqs`](https://github.com/open-quantum-safe/liboqs) via [`liboqs-go`](https://github.com/open-quantum-safe/liboqs-go) 0.17.0; if you do not import `qnsi/crypto`, no native dependency is required.

To use the `qnsi/crypto` subpackage you need `liboqs` available at link time:

| Platform      | Command                                                                                |
| ------------- | -------------------------------------------------------------------------------------- |
| macOS         | `brew install liboqs`                                                                  |
| Debian/Ubuntu | `apt install liboqs-dev`                                                               |
| From source   | `cmake -DBUILD_SHARED_LIBS=ON ...` - see <https://github.com/open-quantum-safe/liboqs> |

Requires Go 1.27.0 or newer. The 0.5.0 unit tests were run with Go 1.27.4.

The upstream Go binding also requires a `liboqs-go.pc` configuration, not just
`liboqs.pc`. This SDK provides `crypto/pkgconfig/liboqs-go.pc`, which requires
the exact liboqs 0.17.0 version. For a source installation, set
`PKG_CONFIG_PATH` to both that directory and the installed library's
`lib/pkgconfig` directory. Set the platform's runtime library search path to
the same installation, or configure an executable rpath. A missing native
library is a build failure, not permission to replace cryptography.

## Quick start

```go
package main

import (
	"context"
	"encoding/base64"
	"fmt"
	"os"

	"github.com/heossihq/qnsi-public/sdks/go/qnsi"
	"github.com/heossihq/qnsi-public/sdks/go/qnsi/audit"
	"github.com/heossihq/qnsi-public/sdks/go/qnsi/kms"
	"github.com/heossihq/qnsi-public/sdks/go/qnsi/vault"
)

func main() {
	c, err := qnsi.NewClient(qnsi.ClientOptions{APIKey: os.Getenv("QNSI_API_KEY")})
	if err != nil { panic(err) }
	defer c.Close()
	ctx := context.Background()

	// ── Vault - PQC-encrypted secret storage ───────────────────────────
	secret, _ := c.Vault().CreateSecret(ctx, vault.CreateSecretRequest{
		Name:       "openai-api-key",
		PayloadB64: base64.StdEncoding.EncodeToString([]byte("sk-...")),
		Algorithm:  "ml-kem-768",
	}, "")
	fmt.Printf("vault id=%v\n", secret["id"])

	// ── KMS - server-side PQC keys ────────────────────────────────────
	key, _ := c.KMS().CreateKey(ctx, kms.CreateKeyRequest{
		Algorithm: "ml-dsa-65",
		Purpose:   "signing",
	}, "")
	signature, _ := c.KMS().Sign(ctx, key["keyId"].(string), []byte("hello"), "")
	ok, _ := c.KMS().Verify(ctx, key["keyId"].(string), []byte("hello"), signature)
	fmt.Println("verify ok:", ok)

	// ── Audit - immutable, hash-chained event log ─────────────────────
	c.Audit().LogEvent(ctx, audit.LogEventRequest{
		EventType: "model.inference",
		Payload:   map[string]any{"modelId": "gpt-4o", "latencyMs": 412},
	}, "")
}
```

## Local PQC primitives

`qnsi/crypto` wraps `liboqs-go` so you don't have to write `oqs` calls directly, and so the algorithm-name surface matches the rest of the QNSI ecosystem:

```go
import "github.com/heossihq/qnsi-public/sdks/go/qnsi/crypto"

kem, _ := crypto.NewKem("ML-KEM-768")
defer kem.Close()
kp, _  := kem.Keygen()
enc, _ := kem.Encapsulate(kp.PublicKey)
ss, _  := kem.Decapsulate(enc.Ciphertext, kp.SecretKey)
// ss == enc.SharedSecret

sig, _ := crypto.NewSig("ML-DSA-65")
defer sig.Close()
sigKp, _ := sig.Keygen()
signature, _ := sig.Sign([]byte("hello"), sigKp.SecretKey)
ok, _        := sig.Verify([]byte("hello"), signature, sigKp.PublicKey)
```

Sizes match the FIPS specs exactly (the SDK reads them from the linked liboqs build).

## Verifying inbound webhooks

QNSI signs every webhook delivery with **ML-DSA-65** (FIPS 204, pure mode, empty
context). `qnsi.VerifyWebhook` checks the signature with the Go standard library's
`crypto/mldsa` package, so webhook receivers need no cgo and no native library.
Pass the **raw body** exactly as received; nothing in it is trusted until the
signature has verified.

```go
import "github.com/heossihq/qnsi-public/sdks/go/qnsi"

func handle(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	if err != nil { http.Error(w, "read error", 400); return }
	event, err := qnsi.VerifyWebhook(body, r.Header, nil) // nil: embedded production key, 5 min skew, time.Now()
	if err != nil { http.Error(w, err.Error(), 400); return }
	// event.WebhookID is stable across retries: use it to de-duplicate.
	if event.EventType == "security.threat.detected.v1" {
		// event.Payload, event.TenantID, event.OccurredAt ...
	}
}
```

Headers read (case-insensitive): `X-QNSI-Webhook-Id`, `X-QNSI-Webhook-Timestamp`,
`X-QNSI-Event-Type`, `X-QNSI-Signature-Key-Id`, and `X-QNSI-Signature`
(`ML-DSA-65=<base64 of the 3309-byte signature>`). The signed message is
`"qnsi-webhook-v1\n" + webhookId + "\n" + timestamp + "\n"` followed by the raw body.

Verification fails closed, in this order, with a `*qnsi.WebhookError`: a required
header is missing; the key id is not trusted; the signature header lacks the
`ML-DSA-65=` prefix, is not base64, or is not 3309 bytes; the timestamp is not
RFC 3339 or is more than `MaxSkew` from now; the signature does not verify; the
body is not a JSON object with string `event_type` and `event_id`, or
`event_type` differs from `X-QNSI-Event-Type`.

Trusted keys: by default only the embedded production key
`qnsi-webhook-2026-12` (`qnsi.DefaultWebhookKeys()`, 1952-byte ML-DSA-65 public
key, SHA3-256 `13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5`)
is trusted. Pass your own map to trust a different set; when you do, only your map
is trusted and the default key is not merged in:

```go
event, err := qnsi.VerifyWebhook(body, r.Header, &qnsi.WebhookVerifyOptions{
	TrustedKeys: map[string][]byte{"qnsi-webhook-2026-12": pinnedPublicKey},
	MaxSkew:     2 * time.Minute, // zero means qnsi.MaxWebhookSkew (5 minutes)
})
```

## Error handling

All errors implement the `qnsi.Error` interface and one of the concrete types below:

| Type                 | When                                                    |
| -------------------- | ------------------------------------------------------- |
| `*qnsi.NetworkError` | DNS, TLS, timeout, or connection failure                |
| `*qnsi.AuthError`    | API key rejected at activation                          |
| `*qnsi.APIError`     | A service returned 4xx/5xx with a structured body       |
| `*qnsi.WebhookError` | Webhook signature, key, timestamp, or body check failed |

```go
import "errors"

if _, err := c.Vault().GetSecret(ctx, "missing"); err != nil {
	var apiErr *qnsi.APIError
	if errors.As(err, &apiErr) {
		fmt.Println("HTTP", apiErr.StatusCode, apiErr.Code)
	}
}
```

## Activation + tier introspection

`qnsi.Client` performs a one-shot handshake against `/billing/v1/sdk/activate` on first use. The result is cached in memory; subsequent calls reuse it until ~1 minute before expiry. You can inspect the current activation:

```go
tenantID, _ := c.TenantID(ctx)
tier, _     := c.Tier(ctx)
limits, _   := c.Limits(ctx)
ok, _       := c.HasFeature(ctx, "sseEnabled")
```

If the activation token is rotated server-side, the SDK invalidates its cache and retries the originating request once on a 401.

## What's covered today

Convenience modules expose the following subsets of service contracts:

- `qnsi/vault` - secret lifecycle, dynamic engine catalog/configuration, provider credentials, lease lifecycle and measured statistics - wraps `services/vault-service`
- `qnsi/kms` - `CreateKey`, `ListKeys`, `GetKey`, `RotateKey`, `DeleteKey`, `Sign`, `Verify`, `Wrap`, `Unwrap` - wraps `services/kms-service`
- `qnsi/audit` - `LogEvent`, `IngestEvents` (batch), `ListEvents` - wraps `services/audit-service`
- `qnsi/auth` - `Login` (caches the session), `RefreshToken`, `Revoke`, `MfaChallenge`/`MfaVerify`, `EvaluateRisk`, `ListRiskPolicies` - wraps `services/auth-service`. Current source also contains WebAuthn and federation workflows; their complete coverage and production acceptance remain NOT VERIFIED. Browser ceremonies and endpoint-specific authentication still apply.
- `qnsi/tenant` - `CreateTenant`, `GetTenant`, `UpdateTenant`, `ListTenants`, `GetCryptoPolicy`, `UpsertCryptoPolicy`, `GetCurrentHealth`, `GetCurrentQuotas` - wraps `services/tenant-service`
- `qnsi/access` - `CreateRole`, `GetRole`, `ListRoles`, `DeleteRole`, `AssignRole`, `RevokeRoleAssignment`, `CheckPermission` - wraps `services/access-control-service`
- `qnsi/billing` - `GetEntitlements`, `IngestMeter`, `IngestMeters`, `ListInvoices`, `GetInvoice`, `GetCreditBalance` - wraps `services/billing-service`
- `qnsi/cryptoinventory` - `ListAssets`, `GetAsset`, `GetAssetStats`, `DiscoverAssets`, `GetReadinessScore` - wraps `services/crypto-inventory-service` (CBOM)
- `qnsi/storage` - `PutObject`, `GetObject`, `DeleteObject`, `ListObjects`, `ListBuckets` - wraps `services/storage-service` (SSE-X)
- `qnsi/search` - `CreateIndex`, `ListIndexes`, `DeleteIndex`, `UpsertVectors`, `Query` - wraps `services/search-service` (vector search)
- `qnsi/ai` - `RegisterModel`, model lifecycle, `SubmitWorkload`, `InvokeInference`, `RegisterArtifact` - wraps `services/ai-orchestrator`

Local primitives + integration:

- `qnsi/crypto` (requires liboqs at link time) - ML-KEM (512/768/1024), ML-DSA (44/65/87), SLH-DSA (12 variants using liboqs `SLH_DSA_*` identifiers), Falcon/FN-DSA (512/1024), plus BIKE, FrodoKEM, Classic-McEliece, MAYO - the liboqs-go surface exposed through QNSI names (CROSS was removed outright on 2026-11-05)
- `qnsi.VerifyWebhook` - ML-DSA-65 webhook signature verification (standard library `crypto/mldsa`, no cgo) + typed `qnsi.WebhookEvent`
- `qnsi.NewClient` - API-key activation against `/billing/v1/sdk/activate` with caching and 401 retry

Each subclient also exposes a `Do(ctx, method, path, body, query, idempotencyKey)` escape hatch so endpoints not yet wrapped above are still callable without dropping to raw HTTP.

### Dynamic Vault contract

`ListDynamicSecretEngines`, `CreateDynamicSecretConfig`,
`ListDynamicSecretConfigs`, `RequestCredentials`, `ListLeases`, `RenewLease`,
`RevokeLease` and `GetDynamicSecretStats` use the mounted dynamic-credential
contract. Configuration creation requires `EngineType` and exactly one of an
operations-approved `ConnectionRef` or `ConnectionSecretID`, the id of a
designated Vault secret in the workspace that holds the admin connection as
JSON, with optional role template and pointer-valued TTL limits.
It does not create account resources or infer a connection approval. Response
maps retain engine-specific credentials, nullable metadata and lifecycle state.
`ListLeases` accepts an optional `includeAllStatuses` boolean; `RevokeLease`
preserves the HTTP 202 `revoking` queue acknowledgement, not proof of completed
provider invalidation. Native-expiry and renewal support remain engine-specific.

Secret and dynamic resource identifiers are encoded as single path segments.
Empty/dot-segment identifiers and nonpositive secret versions fail before HTTP.
Existing secret APIs remain available. The `Algorithm` field is request metadata,
not independent proof of the executed algorithm. `DeleteSecret` is soft deletion.

The local Vault package passes its controlled HTTP contract tests at 100 percent
statement coverage across both production files. Go's statement profile alone
does not establish complete branch/function-entry acceptance. The complete Go
suite still fails its two production verifiers without approved canary credentials;
they were not skipped, mocked into production success or removed. Other Go
coverage gaps, publication, consumer migration, operating-system acceptance and
independent production assurance remain NOT VERIFIED.

## What's coming

- AsyncStream variants for `Storage.GetObject` - large objects without buffering
- Pre-built `qnsi/qnsitest` helper that mocks the QNSI API for tests
- Generated typed responses (currently `map[string]any`) for every method

## License

Apache-2.0. See [LICENSE](../../../LICENSE).
