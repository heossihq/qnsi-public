package cryptoinventory

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/heossihq/qnsi-public/sdks/go/qnsi/internal/qnsicore"
)

// The contract tests below run every exported method against an httptest
// edge gateway. The server answers the real activation handshake and records
// the exact method, escaped path, query, idempotency key and JSON body that
// the SDK put on the wire, then replies with a configured status and body.

const contractTenant = "tenant-test"

type wireRequest struct {
	Method, Path, Query, Idempotency, Body string
}

type contractCase struct {
	name string
	// invoke calls one exported method. Methods that return only an error
	// report a nil result and set errorOnly.
	invoke    func(context.Context, *Client) (any, error)
	want      wireRequest
	errorOnly bool
}

func canonicalJSON(t *testing.T, raw string) string {
	t.Helper()
	if raw == "" {
		return ""
	}
	var decoded any
	if err := json.Unmarshal([]byte(raw), &decoded); err != nil {
		t.Fatalf("invalid JSON %q: %v", raw, err)
	}
	canonical, err := json.Marshal(decoded)
	if err != nil {
		t.Fatal(err)
	}
	return string(canonical)
}

func newContractClient(t *testing.T, status int, response string) (*Client, func() []wireRequest) {
	t.Helper()
	var mu sync.Mutex
	var seen []wireRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == qnsicore.ActivationPath {
			_, _ = io.WriteString(w, `{"tenantId":"`+contractTenant+`","tier":"free","expiresInSeconds":3600}`)
			return
		}
		if r.Header.Get("authorization") != "Bearer test-api-key" || r.Header.Get("content-type") != "application/json" || r.Header.Get("accept") != "application/json" {
			t.Errorf("%s %s: SDK headers missing: %v", r.Method, r.URL.Path, r.Header)
		}
		raw, err := io.ReadAll(r.Body)
		if err != nil {
			t.Errorf("read body: %v", err)
		}
		request := wireRequest{r.Method, r.URL.EscapedPath(), r.URL.RawQuery, r.Header.Get("idempotency-key"), ""}
		if len(raw) > 0 {
			var decoded any
			if err := json.Unmarshal(raw, &decoded); err != nil {
				t.Errorf("%s %s: body is not JSON: %s", r.Method, r.URL.Path, raw)
			}
			canonical, _ := json.Marshal(decoded)
			request.Body = string(canonical)
		}
		mu.Lock()
		seen = append(seen, request)
		mu.Unlock()
		w.WriteHeader(status)
		_, _ = io.WriteString(w, response)
	}))
	t.Cleanup(server.Close)
	activator, err := qnsicore.NewActivator("test-api-key", server.URL, time.Second, server.Client())
	if err != nil {
		t.Fatal(err)
	}
	return New(activator, server.Client(), time.Second), func() []wireRequest {
		mu.Lock()
		defer mu.Unlock()
		return append([]wireRequest(nil), seen...)
	}
}

func isNilResult(result any) bool {
	if result == nil {
		return true
	}
	value := reflect.ValueOf(result)
	switch value.Kind() {
	case reflect.Map, reflect.Slice, reflect.Pointer:
		return value.IsNil()
	}
	return false
}

// runContractCases asserts the exact wire request of every case, that a 200
// response body reaches the caller unchanged, and that a structured backend
// rejection is returned as *qnsicore.APIError with no result.
func runContractCases(t *testing.T, cases []contractCase) {
	t.Helper()
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			client, seen := newContractClient(t, http.StatusOK, `{"id":"result-1","status":"ok"}`)
			result, err := c.invoke(context.Background(), client)
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if c.errorOnly != isNilResult(result) || (!c.errorOnly && !reflect.DeepEqual(result, map[string]any{"id": "result-1", "status": "ok"})) {
				t.Fatalf("result = %#v", result)
			}
			want := c.want
			want.Body = canonicalJSON(t, want.Body)
			if got := seen(); len(got) != 1 || got[0] != want {
				t.Fatalf("wire requests = %#v\nwant [%#v]", got, want)
			}

			client, _ = newContractClient(t, http.StatusConflict, `{"code":"CONFLICT","message":"state conflict"}`)
			result, err = c.invoke(context.Background(), client)
			var api *qnsicore.APIError
			if !errors.As(err, &api) || api.StatusCode != http.StatusConflict || api.Code != "CONFLICT" || api.Message != "state conflict" {
				t.Fatalf("rejection = %#v", err)
			}
			if !isNilResult(result) {
				t.Fatalf("rejected call returned a result: %#v", result)
			}
		})
	}
}
