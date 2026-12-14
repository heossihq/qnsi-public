package kms

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"testing"

	"github.com/heossihq/qnsi-public/sdks/go/qnsi/internal/qnsicore"
)

func TestKMSWireContract(t *testing.T) {
	runContractCases(t, []contractCase{
		{
			name: "ListKeys",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.ListKeys(ctx, map[string]string{"algorithm": "ml-dsa-65"})
			},
			want: wireRequest{http.MethodGet, "/proxy/kms/v1/keys", "algorithm=ml-dsa-65&tenantId=tenant-test", "", ""},
		},
		{
			name:   "GetKey",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetKey(ctx, "key-1") },
			want:   wireRequest{http.MethodGet, "/proxy/kms/v1/keys/key-1", "tenantId=tenant-test", "", ""},
		},
		{
			name:   "RotateKey",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.RotateKey(ctx, "key-1", "idem-rotate") },
			want:   wireRequest{http.MethodPost, "/proxy/kms/v1/keys/key-1/rotate", "tenantId=tenant-test", "idem-rotate", ""},
		},
		{
			name:      "DeleteKey",
			invoke:    func(ctx context.Context, c *Client) (any, error) { return nil, c.DeleteKey(ctx, "key-1") },
			want:      wireRequest{http.MethodDelete, "/proxy/kms/v1/keys/key-1", "tenantId=tenant-test", "", ""},
			errorOnly: true,
		},
	})
}

var uuidV4 = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

func decodeBody(t *testing.T, body string) map[string]any {
	t.Helper()
	var decoded map[string]any
	if err := json.Unmarshal([]byte(body), &decoded); err != nil {
		t.Fatal(err)
	}
	return decoded
}

func TestCreateKeyBodyContract(t *testing.T) {
	exportable := false
	client, seen := newContractClient(t, http.StatusCreated, `{"keyId":"server-key"}`)
	result, err := client.CreateKey(context.Background(), CreateKeyRequest{Algorithm: "ml-dsa-87", Purpose: "signing", Metadata: map[string]any{"team": "payments"}, Exportable: &exportable, CustodyEnforcement: "service"}, "idem-key")
	if err != nil || result["keyId"] != "server-key" {
		t.Fatalf("CreateKey = %v, %v", result, err)
	}
	minimal, err := client.CreateKey(context.Background(), CreateKeyRequest{}, "")
	if err != nil || minimal["keyId"] != "server-key" {
		t.Fatalf("CreateKey minimal = %v, %v", minimal, err)
	}
	requests := seen()
	if len(requests) != 2 {
		t.Fatalf("requests = %#v", requests)
	}
	full, empty := decodeBody(t, requests[0].Body), decodeBody(t, requests[1].Body)
	for i, request := range requests {
		if request.Method != http.MethodPost || request.Path != "/proxy/kms/v1/keys" || request.Query != "tenantId=tenant-test" {
			t.Fatalf("request %d line = %#v", i, request)
		}
	}
	if requests[0].Idempotency != "idem-key" || requests[1].Idempotency != "" {
		t.Fatal("idempotency keys not forwarded exactly")
	}
	fullID, _ := full["keyId"].(string)
	emptyID, _ := empty["keyId"].(string)
	if !uuidV4.MatchString(fullID) || !uuidV4.MatchString(emptyID) || fullID == emptyID {
		t.Fatalf("generated key ids are not distinct UUIDv4 values: %q %q", fullID, emptyID)
	}
	delete(full, "keyId")
	delete(empty, "keyId")
	wantFull := `{"algorithm":"ml-dsa-87","custodyEnforcement":"service","exportable":false,"keyType":"data","metadata":{"purpose":"signing","team":"payments"},"tenantId":"tenant-test"}`
	if got, _ := json.Marshal(full); string(got) != wantFull {
		t.Fatalf("full body = %s", got)
	}
	if got, _ := json.Marshal(empty); string(got) != `{"keyType":"data","tenantId":"tenant-test"}` {
		t.Fatalf("minimal body = %s", got)
	}
}

func TestSignAndVerifyContract(t *testing.T) {
	signature := []byte{0x01, 0x02, 0xfe}
	client, seen := newContractClient(t, http.StatusOK, `{"signature":"`+base64.StdEncoding.EncodeToString(signature)+`","valid":true}`)
	got, err := client.Sign(context.Background(), "key-1", []byte("message"), "idem-sign")
	if err != nil || string(got) != string(signature) {
		t.Fatalf("Sign = %x, %v", got, err)
	}
	valid, err := client.Verify(context.Background(), "key-1", []byte("message"), signature)
	if err != nil || !valid {
		t.Fatalf("Verify = %v, %v", valid, err)
	}
	requests := seen()
	want := []wireRequest{
		{http.MethodPost, "/proxy/kms/v1/keys/key-1/sign", "tenantId=tenant-test", "idem-sign", `{"data":"bWVzc2FnZQ==","tenantId":"tenant-test"}`},
		{http.MethodPost, "/proxy/kms/v1/keys/key-1/verify", "tenantId=tenant-test", "", `{"data":"bWVzc2FnZQ==","signature":"AQL+","tenantId":"tenant-test"}`},
	}
	if len(requests) != 2 || requests[0] != want[0] || requests[1] != want[1] {
		t.Fatalf("requests = %#v", requests)
	}

	for _, response := range []string{`{"valid":false}`, `{"valid":"true"}`, `{}`} {
		client, _ := newContractClient(t, http.StatusOK, response)
		if valid, err := client.Verify(context.Background(), "key-1", []byte("message"), signature); err != nil || valid {
			t.Fatalf("%s: Verify = %v, %v", response, valid, err)
		}
	}
	for _, response := range []string{`{}`, `{"signature":""}`, `{"signature":7}`} {
		client, _ := newContractClient(t, http.StatusOK, response)
		if got, err := client.Sign(context.Background(), "key-1", []byte("message"), ""); got != nil || err == nil || err.Error() != "qnsi: kms.Sign: missing signature in response" {
			t.Fatalf("%s: Sign = %x, %v", response, got, err)
		}
	}
	client, _ = newContractClient(t, http.StatusOK, `{"signature":"%%%"}`)
	if got, err := client.Sign(context.Background(), "key-1", []byte("message"), ""); len(got) != 0 || err == nil {
		t.Fatalf("invalid base64 signature accepted: %x", got)
	}
}

func TestWrapAndUnwrapContract(t *testing.T) {
	cases := []struct {
		name, response string
	}{
		{"current", `{"wrappedKey":"d3JhcHBlZA==","dataKey":"cGxhaW4="}`},
		{"legacy", `{"ciphertextB64":"d3JhcHBlZA==","plaintextB64":"cGxhaW4="}`},
		{"empty-current-falls-back", `{"wrappedKey":"","ciphertextB64":"d3JhcHBlZA==","dataKey":"","plaintextB64":"cGxhaW4="}`},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			client, seen := newContractClient(t, http.StatusOK, c.response)
			wrapped, err := client.Wrap(context.Background(), "key-1", []byte("plain"), "idem-wrap")
			if err != nil || string(wrapped) != "wrapped" {
				t.Fatalf("Wrap = %q, %v", wrapped, err)
			}
			plain, err := client.Unwrap(context.Background(), "key-1", []byte("wrapped"), "idem-unwrap")
			if err != nil || string(plain) != "plain" {
				t.Fatalf("Unwrap = %q, %v", plain, err)
			}
			want := []wireRequest{
				{http.MethodPost, "/proxy/kms/v1/keys/key-1/wrap", "tenantId=tenant-test", "idem-wrap", `{"dataKey":"cGxhaW4=","tenantId":"tenant-test"}`},
				{http.MethodPost, "/proxy/kms/v1/keys/key-1/unwrap", "tenantId=tenant-test", "idem-unwrap", `{"tenantId":"tenant-test","wrappedKey":"d3JhcHBlZA=="}`},
			}
			if got := seen(); len(got) != 2 || got[0] != want[0] || got[1] != want[1] {
				t.Fatalf("requests = %#v", got)
			}
		})
	}

	client, _ := newContractClient(t, http.StatusOK, `{"wrappedKey":7,"dataKey":false}`)
	if got, err := client.Wrap(context.Background(), "key-1", []byte("plain"), ""); got != nil || err == nil || err.Error() != "qnsi: kms.Wrap: missing wrappedKey in response" {
		t.Fatalf("Wrap missing = %q, %v", got, err)
	}
	if got, err := client.Unwrap(context.Background(), "key-1", []byte("wrapped"), ""); got != nil || err == nil || err.Error() != "qnsi: kms.Unwrap: missing dataKey in response" {
		t.Fatalf("Unwrap missing = %q, %v", got, err)
	}
	client, _ = newContractClient(t, http.StatusOK, `{"wrappedKey":"%%%","dataKey":"%%%"}`)
	if _, err := client.Wrap(context.Background(), "key-1", []byte("plain"), ""); err == nil {
		t.Fatal("invalid base64 wrapped key accepted")
	}
	if _, err := client.Unwrap(context.Background(), "key-1", []byte("wrapped"), ""); err == nil {
		t.Fatal("invalid base64 data key accepted")
	}
}

func TestKeyOperationsPropagateRejections(t *testing.T) {
	client, _ := newContractClient(t, http.StatusForbidden, `{"code":"KEY_DISABLED","message":"key disabled"}`)
	ctx := context.Background()
	operations := map[string]func() (any, error){
		"CreateKey": func() (any, error) { return client.CreateKey(ctx, CreateKeyRequest{Algorithm: "ml-kem-768"}, "") },
		"Sign":      func() (any, error) { return client.Sign(ctx, "key-1", []byte("m"), "") },
		"Verify": func() (any, error) {
			valid, err := client.Verify(ctx, "key-1", []byte("m"), []byte("s"))
			if valid {
				return valid, err
			}
			return nil, err
		},
		"Wrap":   func() (any, error) { return client.Wrap(ctx, "key-1", []byte("p"), "") },
		"Unwrap": func() (any, error) { return client.Unwrap(ctx, "key-1", []byte("c"), "") },
	}
	for name, operation := range operations {
		result, err := operation()
		var api *qnsicore.APIError
		if !isNilResult(result) || !errors.As(err, &api) || api.StatusCode != http.StatusForbidden || api.Code != "KEY_DISABLED" || !strings.Contains(err.Error(), "key disabled") {
			t.Fatalf("%s rejection = %#v, %#v", name, result, err)
		}
	}
}
