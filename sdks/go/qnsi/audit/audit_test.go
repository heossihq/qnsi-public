package audit

import (
	"context"
	"net/http"
	"testing"
)

func TestAuditWireContract(t *testing.T) {
	runContractCases(t, []contractCase{
		{
			name: "LogEvent",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.LogEvent(ctx, LogEventRequest{EventType: "key.rotated", Payload: map[string]any{"keyId": "key-1"}, Tags: []string{"kms"}}, "idem-event")
			},
			want: wireRequest{http.MethodPost, "/proxy/audit/v1/events", "tenantId=tenant-test", "idem-event",
				`{"eventType":"key.rotated","payload":{"keyId":"key-1"},"tags":["kms"],"tenantId":"tenant-test"}`},
		},
		{
			name: "IngestEvents",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.IngestEvents(ctx, []LogEventRequest{
					{EventType: "login.succeeded", Payload: map[string]any{"userId": "user-1"}},
					{EventType: "login.failed", Payload: map[string]any{"userId": "user-2"}, Tags: []string{"auth"}},
				}, "idem-batch")
			},
			want: wireRequest{http.MethodPost, "/proxy/audit/v1/events/batch", "tenantId=tenant-test", "idem-batch",
				`{"events":[{"eventType":"login.succeeded","payload":{"userId":"user-1"}},{"eventType":"login.failed","payload":{"userId":"user-2"},"tags":["auth"]}],"tenantId":"tenant-test"}`},
		},
		{
			name: "ListEvents",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.ListEvents(ctx, map[string]string{"eventType": "key.rotated", "limit": "50"})
			},
			want: wireRequest{http.MethodGet, "/proxy/audit/v1/events", "eventType=key.rotated&limit=50&tenantId=tenant-test", "", ""},
		},
	})
}
