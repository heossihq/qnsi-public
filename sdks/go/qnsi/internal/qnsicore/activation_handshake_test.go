package qnsicore

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestNewActivatorDefaultsAndValidation(t *testing.T) {
	for _, key := range []string{"", "   "} {
		if activator, err := NewActivator(key, "", 0, nil); activator != nil || err == nil || !strings.Contains(err.Error(), "api key required") {
			t.Fatalf("NewActivator(%q) = %v, %v", key, activator, err)
		}
	}
	activator, err := NewActivator("test-api-key", "", 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	if activator.BaseURL() != DefaultBaseURL || activator.AuthHeader() != "Bearer test-api-key" {
		t.Fatalf("defaults not applied: %q %q", activator.BaseURL(), activator.AuthHeader())
	}
	if client := activator.HTTPClient(); client == nil || client.Timeout != DefaultTimeout {
		t.Fatalf("default HTTP client = %#v", client)
	}
	caller := &http.Client{}
	activator, err = NewActivator("test-api-key", "https://api.example.invalid///", 3*time.Second, caller)
	if err != nil {
		t.Fatal(err)
	}
	if activator.BaseURL() != "https://api.example.invalid" || activator.HTTPClient() != caller {
		t.Fatal("caller configuration not preserved")
	}
}

func TestActivationHandshakeWireContract(t *testing.T) {
	id, version := currentSDKIdentity()
	SetSDKIdentity("qnsi-go", "1.2.3")
	SetSDKIdentity(" ", "")
	defer SetSDKIdentity(id, version)
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		if r.Method != http.MethodPost || r.URL.Path != ActivationPath || r.URL.RawQuery != "" {
			t.Errorf("activation request = %s %s?%s", r.Method, r.URL.Path, r.URL.RawQuery)
		}
		for header, want := range map[string]string{
			"authorization": "Bearer test-api-key",
			"user-agent":    "qnsi-go/1.2.3",
			"content-type":  "application/json",
			"accept":        "application/json",
		} {
			if got := r.Header.Get(header); got != want {
				t.Errorf("%s = %q, want %q", header, got, want)
			}
		}
		raw, _ := io.ReadAll(r.Body)
		if string(raw) != `{"runtime":"go","sdkId":"qnsi-go","sdkVersion":"1.2.3"}` {
			t.Errorf("activation body = %s", raw)
		}
		_, _ = io.WriteString(w, `{"tenantId":"tenant-a","tier":"pro","activationToken":"token-a","expiresAt":"2099-01-01T00:00:00Z"}`)
	}))
	defer server.Close()
	activator, err := NewActivator("test-api-key", server.URL, 0, server.Client())
	if err != nil {
		t.Fatal(err)
	}
	result, err := activator.Get(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if result.TenantID != "tenant-a" || result.Tier != "pro" || result.ActivationToken != "token-a" || len(result.Limits) != 0 || result.Limits == nil {
		t.Fatalf("decoded activation = %#v", result)
	}
	if !result.ExpiresAt.Equal(time.Date(2099, 1, 1, 0, 0, 0, 0, time.UTC)) || result.Raw["tenantId"] != "tenant-a" {
		t.Fatalf("expiry or raw body lost: %#v", result)
	}
	cached, err := activator.Get(context.Background())
	if err != nil || cached != result || requests.Load() != 1 {
		t.Fatalf("cache not reused: %v requests=%d", err, requests.Load())
	}
}

func TestActivationFailuresAreTyped(t *testing.T) {
	cases := []struct {
		name   string
		status int
		body   string
		check  func(error) bool
	}{
		{"unauthorized", 401, `{"code":"INVALID_API_KEY","message":"revoked"}`, func(err error) bool {
			var auth *AuthError
			return errors.As(err, &auth) && auth.Code == "INVALID_API_KEY" && auth.Message == "revoked"
		}},
		{"forbidden", 403, ``, func(err error) bool {
			var auth *AuthError
			return errors.As(err, &auth) && auth.Message == "activation rejected (HTTP 403)"
		}},
		{"server", 503, `{"error":"unavailable"}`, func(err error) bool {
			var api *APIError
			return errors.As(err, &api) && api.StatusCode == 503 && api.Message == "unavailable"
		}},
		{"not-json", 200, `<html>`, func(err error) bool {
			var api *APIError
			return errors.As(err, &api) && api.StatusCode == 200 && api.Message == "activation response not valid JSON"
		}},
		{"no-tenant", 200, `{"tier":"free","expiresInSeconds":3600}`, func(err error) bool {
			var api *APIError
			return errors.As(err, &api) && api.Message == "activation response missing tenantId"
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(c.status)
				_, _ = io.WriteString(w, c.body)
			}))
			defer server.Close()
			activator, err := NewActivator("test-api-key", server.URL, 0, server.Client())
			if err != nil {
				t.Fatal(err)
			}
			result, err := activator.Get(context.Background())
			if result != nil || !c.check(err) {
				t.Fatalf("Get = %#v, %v", result, err)
			}
		})
	}
}

func TestActivationTransportAndRequestFailures(t *testing.T) {
	refused := errors.New("connection refused")
	httpClient := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) { return nil, refused })}
	activator, err := NewActivator("test-api-key", "https://api.example.invalid", 0, httpClient)
	if err != nil {
		t.Fatal(err)
	}
	var network *NetworkError
	if _, err := activator.Get(context.Background()); !errors.As(err, &network) || !errors.Is(err, refused) || network.Op != http.MethodPost || network.URL != "https://api.example.invalid"+ActivationPath {
		t.Fatalf("transport failure = %#v", err)
	}

	activator, err = NewActivator("test-api-key", "https://bad host.invalid", 0, httpClient)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := activator.Get(context.Background()); err == nil || !strings.HasPrefix(err.Error(), "qnsi: build activation request:") {
		t.Fatalf("invalid base URL = %v", err)
	}
}

func TestActivationBodyEncodingFailureSendsNothing(t *testing.T) {
	encodeFailure := errors.New("encode failure")
	original := marshalActivationBody
	marshalActivationBody = func(any) ([]byte, error) { return nil, encodeFailure }
	defer func() { marshalActivationBody = original }()
	httpClient := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		t.Fatal("request sent after encoding failure")
		return nil, nil
	})}
	activator, err := NewActivator("test-api-key", "https://api.example.invalid", 0, httpClient)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := activator.Get(context.Background()); !errors.Is(err, encodeFailure) || !strings.HasPrefix(err.Error(), "qnsi: marshal activation body:") {
		t.Fatalf("encoding failure = %v", err)
	}
}
