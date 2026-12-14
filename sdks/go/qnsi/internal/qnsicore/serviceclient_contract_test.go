package qnsicore

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type observedRequest struct {
	method, path, query string
	header              http.Header
	body                string
}

// contractServer answers the activation handshake and records every other
// request, replying with the configured status and body.
type contractServer struct {
	mu       sync.Mutex
	requests []observedRequest
	status   int
	response string
	server   *httptest.Server
}

func newContractServer(t *testing.T, status int, response string) *contractServer {
	t.Helper()
	s := &contractServer{status: status, response: response}
	s.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == ActivationPath {
			_, _ = io.WriteString(w, activationJSON)
			return
		}
		raw, _ := io.ReadAll(r.Body)
		s.mu.Lock()
		s.requests = append(s.requests, observedRequest{r.Method, r.URL.Path, r.URL.RawQuery, r.Header.Clone(), string(raw)})
		s.mu.Unlock()
		w.WriteHeader(s.status)
		_, _ = io.WriteString(w, s.response)
	}))
	t.Cleanup(s.server.Close)
	return s
}

func (s *contractServer) only(t *testing.T) observedRequest {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.requests) != 1 {
		t.Fatalf("observed %d requests, want 1", len(s.requests))
	}
	return s.requests[0]
}

func (s *contractServer) client(t *testing.T) *ServiceClient {
	t.Helper()
	activator, err := NewActivator("test-api-key", s.server.URL, 0, s.server.Client())
	if err != nil {
		t.Fatal(err)
	}
	return NewServiceClient(activator, s.server.Client(), "/proxy/kms/v1", time.Second)
}

func TestNewServiceClientDefaultsHTTPClient(t *testing.T) {
	activator, err := NewActivator("test-api-key", "", 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	client := NewServiceClient(activator, nil, "/proxy/vault/v1", 7*time.Second)
	if client.HTTPClient == nil || client.HTTPClient.Timeout != 7*time.Second || client.PathPrefix != "/proxy/vault/v1" || client.Timeout != 7*time.Second || client.Activator != activator {
		t.Fatalf("NewServiceClient = %#v", client)
	}
}

func TestDoWireContract(t *testing.T) {
	server := newContractServer(t, 200, `{"keyId":"key-1"}`)
	result, err := server.client(t).Do(context.Background(), http.MethodPost, "/keys?view=full", map[string]any{"keyType": "data"}, map[string]string{"limit": "5", "cursor": ""}, "idem-1")
	if err != nil || !reflect.DeepEqual(result, map[string]any{"keyId": "key-1"}) {
		t.Fatalf("Do = %v, %v", result, err)
	}
	request := server.only(t)
	if request.method != http.MethodPost || request.path != "/proxy/kms/v1/keys" || request.query != "view=full&limit=5&tenantId=test-tenant" {
		t.Fatalf("request line = %s %s?%s", request.method, request.path, request.query)
	}
	if request.body != `{"keyType":"data","tenantId":"test-tenant"}` {
		t.Fatalf("body = %s", request.body)
	}
	for header, want := range map[string]string{"authorization": "Bearer test-api-key", "content-type": "application/json", "accept": "application/json", "idempotency-key": "idem-1"} {
		if got := request.header.Get(header); got != want {
			t.Errorf("%s = %q, want %q", header, got, want)
		}
	}
}

func TestDoCallerTenantWinsAndNonObjectBodiesPassThrough(t *testing.T) {
	server := newContractServer(t, 200, `{}`)
	if _, err := server.client(t).Do(context.Background(), http.MethodPut, "/keys", map[string]any{"tenantId": "caller-tenant"}, map[string]string{"tenantId": "caller-tenant"}, ""); err != nil {
		t.Fatal(err)
	}
	request := server.only(t)
	if request.query != "tenantId=caller-tenant" || request.body != `{"tenantId":"caller-tenant"}` || request.header.Get("idempotency-key") != "" {
		t.Fatalf("caller tenant overridden: %s %s", request.query, request.body)
	}

	for _, body := range []any{[]string{"a", "b"}, map[string]any(nil)} {
		server := newContractServer(t, 200, `{}`)
		if _, err := server.client(t).Do(context.Background(), http.MethodPost, "/batch", body, nil, ""); err != nil {
			t.Fatal(err)
		}
		want := map[bool]string{true: `["a","b"]`, false: `null`}[body != nil && reflect.TypeOf(body).Kind() == reflect.Slice]
		if got := server.only(t).body; got != want {
			t.Fatalf("non-object body = %s, want %s", got, want)
		}
	}
}

func TestDoResponseDecoding(t *testing.T) {
	cases := []struct {
		status   int
		response string
		want     map[string]any
	}{
		{http.StatusNoContent, ``, map[string]any{}},
		{http.StatusOK, ``, map[string]any{}},
		{http.StatusOK, `[1,2]`, map[string]any{"_raw": []any{float64(1), float64(2)}}},
		{http.StatusOK, `"text"`, map[string]any{"_raw": "text"}},
	}
	for _, c := range cases {
		server := newContractServer(t, c.status, c.response)
		got, err := server.client(t).Do(context.Background(), http.MethodGet, "/keys", nil, nil, "")
		if err != nil || !reflect.DeepEqual(got, c.want) {
			t.Fatalf("%d %q decoded to %#v, %v", c.status, c.response, got, err)
		}
		session, err := server.client(t).SessionDo(context.Background(), http.MethodGet, "/auth/session", nil, nil, "", "")
		if err != nil || !reflect.DeepEqual(session, c.want) {
			t.Fatalf("session %d %q decoded to %#v, %v", c.status, c.response, session, err)
		}
	}
}

func TestDoAndSessionDoErrorMapping(t *testing.T) {
	cases := []struct {
		status           int
		response         string
		code, message    string
		bodyCode, bodyOK bool
	}{
		{404, `{"code":"NOT_FOUND","message":"no key"}`, "NOT_FOUND", "no key", true, true},
		{400, `{"error":"Invalid request body"}`, "", "Invalid request body", false, true},
		{502, `<html>bad gateway</html>`, "", "HTTP 502", false, false},
		{200, `{not json`, "", "response not valid JSON", false, false},
	}
	for _, c := range cases {
		server := newContractServer(t, c.status, c.response)
		client := server.client(t)
		for name, call := range map[string]func() (map[string]any, error){
			"Do": func() (map[string]any, error) {
				return client.Do(context.Background(), http.MethodGet, "/keys", nil, nil, "")
			},
			"SessionDo": func() (map[string]any, error) {
				return client.SessionDo(context.Background(), http.MethodGet, "/auth/session", nil, nil, "jwt", "tenant")
			},
		} {
			result, err := call()
			var api *APIError
			if result != nil || !errors.As(err, &api) || api.StatusCode != c.status || api.Code != c.code || api.Message != c.message || (api.Body != nil) != c.bodyOK {
				t.Fatalf("%s %d %s = %#v, %#v", name, c.status, c.response, result, err)
			}
		}
	}
}

func TestDoPropagatesActivationAndRequestFailures(t *testing.T) {
	rejected := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, `{"code":"INVALID_API_KEY","message":"revoked"}`)
	}))
	defer rejected.Close()
	activator, err := NewActivator("test-api-key", rejected.URL, 0, rejected.Client())
	if err != nil {
		t.Fatal(err)
	}
	var auth *AuthError
	if _, err := NewServiceClient(activator, rejected.Client(), "/proxy/kms/v1", 0).Do(context.Background(), http.MethodGet, "/keys", nil, nil, ""); !errors.As(err, &auth) || auth.Code != "INVALID_API_KEY" {
		t.Fatalf("activation failure = %#v", err)
	}

	server := newContractServer(t, 200, `{}`)
	client := server.client(t)
	if _, err := client.Do(context.Background(), "BAD METHOD", "/keys", nil, nil, ""); err == nil || !strings.HasPrefix(err.Error(), "qnsi: build request:") {
		t.Fatalf("invalid method = %v", err)
	}
	if _, err := client.Do(context.Background(), http.MethodPost, "/keys", map[string]any{"bad": make(chan int)}, nil, ""); err == nil || !strings.HasPrefix(err.Error(), "qnsi: marshal request body:") {
		t.Fatalf("unencodable body = %v", err)
	}
	if _, err := client.SessionDo(context.Background(), "BAD METHOD", "/auth/session", nil, nil, "", ""); err == nil || !strings.HasPrefix(err.Error(), "qnsi: build request:") {
		t.Fatalf("session invalid method = %v", err)
	}
	if _, err := client.SessionDo(context.Background(), http.MethodPost, "/auth/session", make(chan int), nil, "", ""); err == nil || !strings.HasPrefix(err.Error(), "qnsi: marshal request body:") {
		t.Fatalf("session unencodable body = %v", err)
	}
	server.mu.Lock()
	defer server.mu.Unlock()
	if len(server.requests) != 0 {
		t.Fatal("a request was sent after a local request failure")
	}
}

func TestSessionDoTransportFailure(t *testing.T) {
	refused := errors.New("connection refused")
	httpClient := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) { return nil, refused })}
	activator, err := NewActivator("test-api-key", "https://api.example.invalid", 0, httpClient)
	if err != nil {
		t.Fatal(err)
	}
	var network *NetworkError
	_, err = NewServiceClient(activator, httpClient, "", 0).SessionDo(context.Background(), http.MethodGet, "/auth/session", nil, nil, "", "")
	if !errors.As(err, &network) || !errors.Is(err, refused) || network.URL != "https://api.example.invalid/auth/session" {
		t.Fatalf("session transport failure = %#v", err)
	}
}

func TestDoRetryFailuresAreReturned(t *testing.T) {
	t.Run("reactivation", func(t *testing.T) {
		var activations atomic.Int32
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == ActivationPath {
				if activations.Add(1) == 1 {
					_, _ = io.WriteString(w, activationJSON)
					return
				}
				w.WriteHeader(http.StatusForbidden)
				_, _ = io.WriteString(w, `{"code":"KEY_DISABLED","message":"disabled"}`)
				return
			}
			w.WriteHeader(http.StatusUnauthorized)
		}))
		defer server.Close()
		activator, err := NewActivator("test-api-key", server.URL, 0, server.Client())
		if err != nil {
			t.Fatal(err)
		}
		var auth *AuthError
		if _, err := NewServiceClient(activator, server.Client(), "/proxy/kms/v1", 0).Do(context.Background(), http.MethodGet, "/keys", nil, nil, ""); !errors.As(err, &auth) || auth.Code != "KEY_DISABLED" || activations.Load() != 2 {
			t.Fatalf("reactivation failure = %#v (activations %d)", err, activations.Load())
		}
	})
	t.Run("retry-transport", func(t *testing.T) {
		refused := errors.New("connection reset")
		calls := 0
		httpClient := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			if request.URL.Path == ActivationPath {
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(activationJSON)), Request: request}, nil
			}
			calls++
			if calls == 1 {
				return &http.Response{StatusCode: 401, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{}`)), Request: request}, nil
			}
			return nil, refused
		})}
		activator, err := NewActivator("test-api-key", "https://api.example.invalid", 0, httpClient)
		if err != nil {
			t.Fatal(err)
		}
		var network *NetworkError
		if _, err := NewServiceClient(activator, httpClient, "/proxy/kms/v1", 0).Do(context.Background(), http.MethodGet, "/keys", nil, nil, ""); !errors.As(err, &network) || !errors.Is(err, refused) || calls != 2 {
			t.Fatalf("retry transport failure = %#v (calls %d)", err, calls)
		}
	})
}

func TestSessionDoWireContract(t *testing.T) {
	server := newContractServer(t, 200, `{"ok":true}`)
	client := server.client(t)
	result, err := client.SessionDo(context.Background(), http.MethodPost, "/edge/auth/login?flow=password", map[string]any{"email": "user@example.test"}, map[string]string{"tenantId": "tenant-b", "hint": ""}, "", "")
	if err != nil || result["ok"] != true {
		t.Fatalf("SessionDo = %v, %v", result, err)
	}
	request := server.only(t)
	if request.method != http.MethodPost || request.path != "/edge/auth/login" || request.query != "flow=password&tenantId=tenant-b" || request.body != `{"email":"user@example.test"}` {
		t.Fatalf("session request = %s %s?%s %s", request.method, request.path, request.query, request.body)
	}
	if request.header.Get("authorization") != "" || request.header.Get("x-qnsi-tenant-id") != "" || request.header.Get("user-agent") != UserAgent() || request.header.Get("content-type") != "application/json" || request.header.Get("accept") != "application/json" {
		t.Fatalf("unauthenticated session headers = %v", request.header)
	}

	for _, query := range []map[string]string{{"tenantId": "tenant-c"}, {"empty": ""}} {
		server := newContractServer(t, 200, `{}`)
		if _, err := server.client(t).SessionDo(context.Background(), http.MethodGet, "/auth/risk/policies", nil, query, "jwt", "tenant-c"); err != nil {
			t.Fatal(err)
		}
		request := server.only(t)
		want := map[bool]string{true: "tenantId=tenant-c", false: ""}[query["tenantId"] != ""]
		if request.query != want || request.body != "" || request.header.Get("authorization") != "Bearer jwt" || request.header.Get("x-qnsi-tenant-id") != "tenant-c" {
			t.Fatalf("session query %v produced %q %v", query, request.query, request.header)
		}
	}
}
