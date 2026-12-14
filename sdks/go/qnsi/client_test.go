package qnsi_test

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/heossihq/qnsi-public/sdks/go/qnsi"
	"github.com/heossihq/qnsi-public/sdks/go/qnsi/audit"
	"github.com/heossihq/qnsi-public/sdks/go/qnsi/auth"
)

func TestNewClientDefaultsAndValidation(t *testing.T) {
	if client, err := qnsi.NewClient(qnsi.ClientOptions{}); client != nil || err == nil || !strings.Contains(err.Error(), "api key required") {
		t.Fatalf("NewClient without key = %v, %v", client, err)
	}
	client, err := qnsi.NewClient(qnsi.ClientOptions{APIKey: "test-api-key"})
	if err != nil {
		t.Fatal(err)
	}
	if client.Activator().BaseURL() != "https://api.qnsi.heossi.com" || client.Activator().HTTPClient().Timeout != 15*time.Second {
		t.Fatalf("defaults = %s %s", client.Activator().BaseURL(), client.Activator().HTTPClient().Timeout)
	}
	if err := client.Close(); err != nil {
		t.Fatal(err)
	}
}

// identityServer answers the activation handshake with the given limits and
// records the path of every service request.
func identityServer(t *testing.T, limits string) (*qnsi.Client, func() []string) {
	t.Helper()
	var mu sync.Mutex
	var paths []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/billing/v1/sdk/activate" {
			_, _ = io.WriteString(w, `{"tenantId":"tenant-z","tier":"enterprise","limits":`+limits+`,"expiresInSeconds":3600}`)
			return
		}
		mu.Lock()
		paths = append(paths, r.Method+" "+r.URL.Path)
		mu.Unlock()
		if r.URL.Path == "/proxy/auth/webauthn/authenticate/start" {
			_, _ = io.WriteString(w, `{"challengeId":"auth-1"}`)
			return
		}
		_, _ = io.WriteString(w, `{"ok":true}`)
	}))
	t.Cleanup(server.Close)
	client, err := qnsi.NewClient(qnsi.ClientOptions{APIKey: "test-api-key", BaseURL: server.URL, Timeout: 2 * time.Second, HTTPClient: server.Client()})
	if err != nil {
		t.Fatal(err)
	}
	return client, func() []string {
		mu.Lock()
		defer mu.Unlock()
		return append([]string(nil), paths...)
	}
}

func TestClientActivationAccessors(t *testing.T) {
	client, _ := identityServer(t, `{"sseEnabled":true,"vectorSearch":false,"maxKeys":10}`)
	ctx := context.Background()
	if err := client.EnsureActivated(ctx); err != nil {
		t.Fatal(err)
	}
	result, err := qnsi.EnsureActivated(ctx, client.Activator())
	if err != nil || result.TenantID != "tenant-z" {
		t.Fatalf("EnsureActivated = %#v, %v", result, err)
	}
	if tenant, err := client.TenantID(ctx); err != nil || tenant != "tenant-z" {
		t.Fatalf("TenantID = %q, %v", tenant, err)
	}
	if tier, err := client.Tier(ctx); err != nil || tier != "enterprise" {
		t.Fatalf("Tier = %q, %v", tier, err)
	}
	if limits, err := client.Limits(ctx); err != nil || !reflect.DeepEqual(limits, map[string]any{"sseEnabled": true, "vectorSearch": false, "maxKeys": float64(10)}) {
		t.Fatalf("Limits = %#v, %v", limits, err)
	}
	for feature, want := range map[string]bool{"sseEnabled": true, "vectorSearch": false, "maxKeys": false, "absent": false} {
		if got, err := client.HasFeature(ctx, feature); err != nil || got != want {
			t.Errorf("HasFeature(%q) = %v, %v; want %v", feature, got, err, want)
		}
	}
}

func TestClientActivationAccessorsPropagateRejection(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, `{"code":"INVALID_API_KEY","message":"revoked"}`)
	}))
	defer server.Close()
	client, err := qnsi.NewClient(qnsi.ClientOptions{APIKey: "test-api-key", BaseURL: server.URL, HTTPClient: server.Client()})
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	check := func(name string, err error) {
		t.Helper()
		var authError *qnsi.AuthError
		if !errors.As(err, &authError) || authError.Code != "INVALID_API_KEY" {
			t.Errorf("%s error = %#v", name, err)
		}
	}
	check("EnsureActivated", client.EnsureActivated(ctx))
	result, err := qnsi.EnsureActivated(ctx, client.Activator())
	check("package EnsureActivated", err)
	tenant, err := client.TenantID(ctx)
	check("TenantID", err)
	tier, err := client.Tier(ctx)
	check("Tier", err)
	limits, err := client.Limits(ctx)
	check("Limits", err)
	feature, err := client.HasFeature(ctx, "sseEnabled")
	check("HasFeature", err)
	if result != nil || tenant != "" || tier != "" || limits != nil || feature {
		t.Fatal("rejected activation produced identity values")
	}
}

// Every service accessor must be wired to the client's activator, HTTP client
// and the service's edge-gateway prefix.
func TestClientServiceAccessorsShareActivationAndRouting(t *testing.T) {
	client, seen := identityServer(t, `{}`)
	ctx := context.Background()
	calls := []func() error{
		func() error { _, err := client.Vault().ListSecretVersions(ctx, "secret-1"); return err },
		func() error { _, err := client.KMS().ListKeys(ctx, nil); return err },
		func() error { _, err := client.Audit().ListEvents(ctx, nil); return err },
		func() error {
			_, err := client.Auth().AuthenticatePasskeyStart(ctx, auth.PasskeyAuthenticationRequest{UserID: "user-1", TenantID: "tenant-z"})
			return err
		},
		func() error { _, err := client.Tenant().GetTenant(ctx, "tenant-z"); return err },
		func() error { _, err := client.Access().ListRoles(ctx, nil); return err },
		func() error { _, err := client.Billing().GetEntitlements(ctx); return err },
		func() error { _, err := client.CryptoInventory().ListAssets(ctx, nil); return err },
		func() error { _, err := client.Storage().ListBuckets(ctx); return err },
		func() error { _, err := client.Search().ListIndexes(ctx); return err },
		func() error { _, err := client.AI().ListModels(ctx, nil); return err },
	}
	for i, call := range calls {
		if err := call(); err != nil {
			t.Fatalf("accessor %d: %v", i, err)
		}
	}
	want := []string{
		"GET /proxy/vault/v1/secrets/secret-1/versions",
		"GET /proxy/kms/v1/keys",
		"GET /proxy/audit/v1/events",
		"POST /proxy/auth/webauthn/authenticate/start",
		"GET /proxy/tenant/v1/tenants/tenant-z",
		"GET /proxy/access/v1/roles",
		"GET /proxy/billing/v1/entitlements",
		"GET /proxy/crypto/v1/assets",
		"GET /proxy/storage/v1/buckets",
		"GET /proxy/search/v1/indexes",
		"GET /proxy/ai/v1/models",
	}
	if got := seen(); !reflect.DeepEqual(got, want) {
		t.Fatalf("service routing:\n got %v\nwant %v", got, want)
	}
	if _, err := client.Audit().LogEvent(ctx, audit.LogEventRequest{EventType: "test.event"}, ""); err != nil {
		t.Fatal(err)
	}
}
