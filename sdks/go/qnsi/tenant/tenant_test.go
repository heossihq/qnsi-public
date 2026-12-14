package tenant

import (
	"context"
	"net/http"
	"testing"
)

func TestTenantWireContract(t *testing.T) {
	runContractCases(t, []contractCase{
		{
			name: "CreateTenant",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.CreateTenant(ctx, CreateTenantRequest{Name: "Subsidiary", Slug: "subsidiary", Tier: "business", ParentTenantID: "tenant-test", Metadata: map[string]any{"region": "sg"}}, "idem-tenant")
			},
			want: wireRequest{http.MethodPost, "/proxy/tenant/v1/tenants", "tenantId=tenant-test", "idem-tenant",
				`{"name":"Subsidiary","slug":"subsidiary","tier":"business","parentTenantId":"tenant-test","metadata":{"region":"sg"},"tenantId":"tenant-test"}`},
		},
		{
			name:   "GetTenant",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetTenant(ctx, "tenant-child") },
			want:   wireRequest{http.MethodGet, "/proxy/tenant/v1/tenants/tenant-child", "tenantId=tenant-test", "", ""},
		},
		{
			name: "UpdateTenant",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.UpdateTenant(ctx, "tenant-child", map[string]any{"name": "Renamed"}, "idem-update")
			},
			want: wireRequest{http.MethodPatch, "/proxy/tenant/v1/tenants/tenant-child", "tenantId=tenant-test", "idem-update",
				`{"name":"Renamed","tenantId":"tenant-test"}`},
		},
		{
			name: "ListTenants",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.ListTenants(ctx, map[string]string{"cursor": "next-1"})
			},
			want: wireRequest{http.MethodGet, "/proxy/tenant/v1/tenants", "cursor=next-1&tenantId=tenant-test", "", ""},
		},
		{
			name:   "GetCryptoPolicy",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetCryptoPolicy(ctx, "tenant-child") },
			want:   wireRequest{http.MethodGet, "/proxy/tenant/v1/tenants/tenant-child/crypto-policy", "tenantId=tenant-test", "", ""},
		},
		{
			name: "UpsertCryptoPolicy",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.UpsertCryptoPolicy(ctx, "tenant-child", map[string]any{"policyTier": "strict"}, "idem-policy")
			},
			want: wireRequest{http.MethodPut, "/proxy/tenant/v1/tenants/tenant-child/crypto-policy", "tenantId=tenant-test", "idem-policy",
				`{"policyTier":"strict","tenantId":"tenant-test"}`},
		},
		{
			name:   "GetCurrentHealth",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetCurrentHealth(ctx, "tenant-child") },
			want:   wireRequest{http.MethodGet, "/proxy/tenant/v1/tenants/tenant-child/health", "tenantId=tenant-test", "", ""},
		},
		{
			name:   "GetCurrentQuotas",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetCurrentQuotas(ctx, "tenant-child") },
			want:   wireRequest{http.MethodGet, "/proxy/tenant/v1/tenants/tenant-child/quotas", "tenantId=tenant-test", "", ""},
		},
		{
			name: "Do",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.Do(ctx, http.MethodDelete, "/tenants/tenant-child/members/user-1", nil, nil, "idem-member")
			},
			want: wireRequest{http.MethodDelete, "/proxy/tenant/v1/tenants/tenant-child/members/user-1", "tenantId=tenant-test", "idem-member", ""},
		},
	})
}
