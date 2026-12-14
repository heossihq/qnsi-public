package storage

import (
	"context"
	"errors"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/heossihq/qnsi-public/sdks/go/qnsi/internal/qnsicore"
)

func TestStorageWireContract(t *testing.T) {
	runContractCases(t, []contractCase{
		{
			name: "PutObject",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.PutObject(ctx, "reports", "2026/q4.pdf", PutObjectRequest{DataB64: "cGRm", ContentType: "application/pdf", SSEAlgorithm: "ml-kem-768", Metadata: map[string]any{"owner": "finance"}}, "idem-put")
			},
			want: wireRequest{http.MethodPut, "/proxy/storage/v1/buckets/reports/objects/2026/q4.pdf", "tenantId=tenant-test", "idem-put",
				`{"dataB64":"cGRm","contentType":"application/pdf","sseAlgorithm":"ml-kem-768","metadata":{"owner":"finance"},"tenantId":"tenant-test"}`},
		},
		{
			name: "DeleteObject",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return nil, c.DeleteObject(ctx, "reports", "q4.pdf")
			},
			want:      wireRequest{http.MethodDelete, "/proxy/storage/v1/buckets/reports/objects/q4.pdf", "tenantId=tenant-test", "", ""},
			errorOnly: true,
		},
		{
			name: "ListObjects",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.ListObjects(ctx, "reports", map[string]string{"prefix": "2026/"})
			},
			want: wireRequest{http.MethodGet, "/proxy/storage/v1/buckets/reports/objects", "prefix=2026%2F&tenantId=tenant-test", "", ""},
		},
		{
			name:   "ListBuckets",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.ListBuckets(ctx) },
			want:   wireRequest{http.MethodGet, "/proxy/storage/v1/buckets", "tenantId=tenant-test", "", ""},
		},
		{
			name: "Do",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.Do(ctx, http.MethodPost, "/buckets", map[string]any{"name": "archive"}, nil, "idem-bucket")
			},
			want: wireRequest{http.MethodPost, "/proxy/storage/v1/buckets", "tenantId=tenant-test", "idem-bucket",
				`{"name":"archive","tenantId":"tenant-test"}`},
		},
	})
}

func TestGetObjectDecodesPayload(t *testing.T) {
	client, seen := newContractClient(t, http.StatusOK, `{"dataB64":"aGVsbG8gUU5TSQ==","contentType":"text/plain"}`)
	payload, descriptor, err := client.GetObject(context.Background(), "reports", "hello.txt")
	if err != nil || string(payload) != "hello QNSI" {
		t.Fatalf("GetObject = %q, %v", payload, err)
	}
	if !reflect.DeepEqual(descriptor, map[string]any{"dataB64": "aGVsbG8gUU5TSQ==", "contentType": "text/plain"}) {
		t.Fatalf("descriptor = %#v", descriptor)
	}
	want := wireRequest{http.MethodGet, "/proxy/storage/v1/buckets/reports/objects/hello.txt", "tenantId=tenant-test", "", ""}
	if got := seen(); len(got) != 1 || got[0] != want {
		t.Fatalf("wire requests = %#v", got)
	}
}

func TestGetObjectRejectsMissingOrInvalidPayload(t *testing.T) {
	cases := []struct {
		response, message string
	}{
		{`{"contentType":"text/plain"}`, "qnsi: storage.GetObject: response missing dataB64"},
		{`{"dataB64":""}`, "qnsi: storage.GetObject: response missing dataB64"},
		{`{"dataB64":"not base64!"}`, "qnsi: storage.GetObject: dataB64 not valid base64:"},
	}
	for _, c := range cases {
		client, _ := newContractClient(t, http.StatusOK, c.response)
		payload, descriptor, err := client.GetObject(context.Background(), "reports", "hello.txt")
		if payload != nil || descriptor == nil || err == nil || !strings.HasPrefix(err.Error(), c.message) {
			t.Fatalf("%s: GetObject = %q, %#v, %v", c.response, payload, descriptor, err)
		}
	}
	client, _ := newContractClient(t, http.StatusNotFound, `{"code":"NOT_FOUND","message":"no object"}`)
	payload, descriptor, err := client.GetObject(context.Background(), "reports", "missing.txt")
	var api *qnsicore.APIError
	if payload != nil || descriptor != nil || !errors.As(err, &api) || api.StatusCode != http.StatusNotFound || api.Code != "NOT_FOUND" {
		t.Fatalf("GetObject rejection = %q, %#v, %#v", payload, descriptor, err)
	}
}
