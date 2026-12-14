package billing

import (
	"context"
	"net/http"
	"testing"
)

func TestBillingWireContract(t *testing.T) {
	runContractCases(t, []contractCase{
		{
			name:   "GetEntitlements",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetEntitlements(ctx) },
			want:   wireRequest{http.MethodGet, "/proxy/billing/v1/entitlements", "tenantId=tenant-test", "", ""},
		},
		{
			name: "IngestMeter",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.IngestMeter(ctx, IngestMeterRequest{MeterID: "kms.sign", Quantity: 2.5, OccurredAt: "2026-12-14T00:00:00Z", Metadata: map[string]any{"keyId": "key-1"}}, "idem-meter")
			},
			want: wireRequest{http.MethodPost, "/proxy/billing/v1/meters", "tenantId=tenant-test", "idem-meter",
				`{"meterId":"kms.sign","quantity":2.5,"occurredAt":"2026-12-14T00:00:00Z","metadata":{"keyId":"key-1"},"tenantId":"tenant-test"}`},
		},
		{
			name: "IngestMeters",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.IngestMeters(ctx, []IngestMeterRequest{{MeterID: "vault.read", Quantity: 1}, {MeterID: "vault.write", Quantity: 3}}, "idem-meters")
			},
			want: wireRequest{http.MethodPost, "/proxy/billing/v1/meters/batch", "tenantId=tenant-test", "idem-meters",
				`{"meters":[{"meterId":"vault.read","quantity":1},{"meterId":"vault.write","quantity":3}],"tenantId":"tenant-test"}`},
		},
		{
			name: "ListInvoices",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.ListInvoices(ctx, map[string]string{"status": "paid", "limit": "5"})
			},
			want: wireRequest{http.MethodGet, "/proxy/billing/v1/invoices", "limit=5&status=paid&tenantId=tenant-test", "", ""},
		},
		{
			name:   "GetInvoice",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetInvoice(ctx, "invoice-1") },
			want:   wireRequest{http.MethodGet, "/proxy/billing/v1/invoices/invoice-1", "tenantId=tenant-test", "", ""},
		},
		{
			name:   "GetCreditBalance",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetCreditBalance(ctx, "tenant-test") },
			want:   wireRequest{http.MethodGet, "/proxy/billing/v1/credits/balance/tenant-test", "tenantId=tenant-test", "", ""},
		},
		{
			name: "Do",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.Do(ctx, http.MethodPost, "/usage/export", map[string]any{"format": "csv"}, nil, "idem-export")
			},
			want: wireRequest{http.MethodPost, "/proxy/billing/v1/usage/export", "tenantId=tenant-test", "idem-export",
				`{"format":"csv","tenantId":"tenant-test"}`},
		},
	})
}
