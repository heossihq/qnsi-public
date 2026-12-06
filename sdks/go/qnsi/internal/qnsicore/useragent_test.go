package qnsicore

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestServiceRequestsIdentifyTheSDK(t *testing.T) {
	id, version := currentSDKIdentity()
	SetSDKIdentity("qnsi-go-test", "9.9.9")
	defer SetSDKIdentity(id, version)
	if got := UserAgent(); got != "qnsi-go/9.9.9" {
		t.Fatalf("UserAgent() = %q", got)
	}
	var seen string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = r.Header.Get("user-agent")
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, srv.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("user-agent", UserAgent())
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if seen != "qnsi-go/9.9.9" {
		t.Fatalf("server saw user-agent %q", seen)
	}
}
