package cryptoinventory

import (
	"context"
	"net/http"
	"testing"
)

func TestCryptoInventoryWireContract(t *testing.T) {
	runContractCases(t, []contractCase{
		{
			name: "ListAssets",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.ListAssets(ctx, map[string]string{"algorithm": "RSA-2048", "status": "active"})
			},
			want: wireRequest{http.MethodGet, "/proxy/crypto/v1/assets", "algorithm=RSA-2048&status=active&tenantId=tenant-test", "", ""},
		},
		{
			name:   "GetAsset",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetAsset(ctx, "asset-1") },
			want:   wireRequest{http.MethodGet, "/proxy/crypto/v1/assets/asset-1", "tenantId=tenant-test", "", ""},
		},
		{
			name:   "GetAssetStatsExplicitTenant",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetAssetStats(ctx, "tenant-explicit") },
			want:   wireRequest{http.MethodGet, "/proxy/crypto/v1/assets/stats", "tenantId=tenant-explicit", "", ""},
		},
		{
			name: "DiscoverAssets",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.DiscoverAssets(ctx, DiscoverAssetsRequest{Targets: []string{"api.example.test:443"}, Modes: []string{"tls"}, Options: map[string]any{"timeoutMs": 5000}}, "idem-discover")
			},
			want: wireRequest{http.MethodPost, "/proxy/crypto/v1/assets/discover", "tenantId=tenant-test", "idem-discover",
				`{"targets":["api.example.test:443"],"modes":["tls"],"options":{"timeoutMs":5000},"tenantId":"tenant-test"}`},
		},
		{
			name: "DiscoverAssetsFromSource",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.DiscoverAssetsFromSource(ctx, "code_repo", "idem-source")
			},
			want: wireRequest{http.MethodPost, "/proxy/crypto/v1/assets/discover", "tenantId=tenant-test", "idem-source",
				`{"source":"code_repo","tenantId":"tenant-test"}`},
		},
		{
			name:   "GetReadinessScoreActivatedTenant",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetReadinessScore(ctx, "") },
			want:   wireRequest{http.MethodGet, "/proxy/crypto/v1/readiness", "tenantId=tenant-test", "", ""},
		},
		{
			name: "Do",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.Do(ctx, http.MethodPost, "/policies", map[string]any{"name": "retire-rsa"}, nil, "idem-policy")
			},
			want: wireRequest{http.MethodPost, "/proxy/crypto/v1/policies", "tenantId=tenant-test", "idem-policy",
				`{"name":"retire-rsa","tenantId":"tenant-test"}`},
		},
	})
}
