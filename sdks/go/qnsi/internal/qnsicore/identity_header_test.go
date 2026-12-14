package qnsicore

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestSessionDoSendsQNSITenantHeader(t *testing.T) {
	var gotNew, gotOld, gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotNew = r.Header.Get("x-qnsi-tenant-id")
		gotOld = r.Header.Get("x-qnsp-tenant-id")
		gotAuth = r.Header.Get("authorization")
		w.Header().Set("content-type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()
	act, err := NewActivator("qnsi_pqc_test", srv.URL, 5*time.Second, srv.Client())
	if err != nil {
		t.Fatal(err)
	}
	c := &ServiceClient{Activator: act, HTTPClient: srv.Client()}
	if _, err := c.SessionDo(context.Background(), http.MethodGet, "/auth/risk/policies", nil, nil, "session-jwt", "tenant-123"); err != nil {
		t.Fatalf("SessionDo: %v", err)
	}
	if gotNew != "tenant-123" {
		t.Fatalf("x-qnsi-tenant-id = %q, want tenant-123", gotNew)
	}
	if gotOld != "" {
		t.Fatalf("legacy x-qnsp-tenant-id must not be sent, got %q", gotOld)
	}
	if gotAuth != "Bearer session-jwt" {
		t.Fatalf("authorization = %q", gotAuth)
	}
}

func TestDefaultSDKIDIsQNSIGo(t *testing.T) {
	sdkIdentityMu.RLock()
	defer sdkIdentityMu.RUnlock()
	if sdkID != "qnsi-go" {
		t.Fatalf("sdkID = %q, want qnsi-go", sdkID)
	}
}
