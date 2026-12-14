package search

import (
	"context"
	"net/http"
	"testing"
)

func TestSearchWireContract(t *testing.T) {
	runContractCases(t, []contractCase{
		{
			name: "CreateIndex",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.CreateIndex(ctx, CreateIndexRequest{Name: "documents", Dimensions: 3, Metric: "cosine", Algorithm: "ml-kem-768", Metadata: map[string]any{"team": "search"}}, "idem-index")
			},
			want: wireRequest{http.MethodPost, "/proxy/search/v1/indexes", "tenantId=tenant-test", "idem-index",
				`{"name":"documents","dimensions":3,"metric":"cosine","algorithm":"ml-kem-768","metadata":{"team":"search"},"tenantId":"tenant-test"}`},
		},
		{
			name:   "ListIndexes",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.ListIndexes(ctx) },
			want:   wireRequest{http.MethodGet, "/proxy/search/v1/indexes", "tenantId=tenant-test", "", ""},
		},
		{
			name:      "DeleteIndex",
			invoke:    func(ctx context.Context, c *Client) (any, error) { return nil, c.DeleteIndex(ctx, "documents") },
			want:      wireRequest{http.MethodDelete, "/proxy/search/v1/indexes/documents", "tenantId=tenant-test", "", ""},
			errorOnly: true,
		},
		{
			name: "UpsertVectors",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.UpsertVectors(ctx, "documents", UpsertVectorsRequest{Vectors: []Vector{
					{ID: "doc-1", Values: []float32{0.5, -0.25, 1}, Metadata: map[string]any{"lang": "en"}},
					{ID: "doc-2", Values: []float32{0, 0.125, 2}},
				}}, "idem-upsert")
			},
			want: wireRequest{http.MethodPost, "/proxy/search/v1/indexes/documents/vectors", "tenantId=tenant-test", "idem-upsert",
				`{"vectors":[{"id":"doc-1","values":[0.5,-0.25,1],"metadata":{"lang":"en"}},{"id":"doc-2","values":[0,0.125,2]}],"tenantId":"tenant-test"}`},
		},
		{
			name: "Query",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.Query(ctx, "documents", QueryRequest{Vector: []float32{0.5, 0.5, 0}, TopK: 2, Filter: map[string]any{"lang": "en"}})
			},
			want: wireRequest{http.MethodPost, "/proxy/search/v1/indexes/documents/query", "tenantId=tenant-test", "",
				`{"vector":[0.5,0.5,0],"topK":2,"filter":{"lang":"en"},"tenantId":"tenant-test"}`},
		},
		{
			name: "Do",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.Do(ctx, http.MethodGet, "/indexes/documents/stats", nil, nil, "")
			},
			want: wireRequest{http.MethodGet, "/proxy/search/v1/indexes/documents/stats", "tenantId=tenant-test", "", ""},
		},
	})
}
