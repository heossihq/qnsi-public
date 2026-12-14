package ai

import (
	"context"
	"net/http"
	"testing"
)

func TestAIWireContract(t *testing.T) {
	runContractCases(t, []contractCase{
		{
			name: "RegisterModel",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.RegisterModel(ctx, RegisterModelRequest{Name: "classifier", Version: "1.0.0", Provider: "local", Capabilities: []string{"classify"}, Metadata: map[string]any{"owner": "ml"}}, "idem-model")
			},
			want: wireRequest{http.MethodPost, "/proxy/ai/v1/models", "tenantId=tenant-test", "idem-model",
				`{"name":"classifier","version":"1.0.0","provider":"local","capabilities":["classify"],"metadata":{"owner":"ml"},"tenantId":"tenant-test"}`},
		},
		{
			name: "RegisterModelOmitsEmptyOptionalFields",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.RegisterModel(ctx, RegisterModelRequest{Name: "classifier", Version: "1.0.1", Provider: "local"}, "")
			},
			want: wireRequest{http.MethodPost, "/proxy/ai/v1/models", "tenantId=tenant-test", "",
				`{"name":"classifier","version":"1.0.1","provider":"local","tenantId":"tenant-test"}`},
		},
		{
			name: "ListModels",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.ListModels(ctx, map[string]string{"status": "active"})
			},
			want: wireRequest{http.MethodGet, "/proxy/ai/v1/models", "status=active&tenantId=tenant-test", "", ""},
		},
		{
			name:   "GetModel",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetModel(ctx, "model-1") },
			want:   wireRequest{http.MethodGet, "/proxy/ai/v1/models/model-1", "tenantId=tenant-test", "", ""},
		},
		{
			name: "UpdateModel",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.UpdateModel(ctx, "model-1", map[string]any{"description": "updated"}, "idem-update")
			},
			want: wireRequest{http.MethodPatch, "/proxy/ai/v1/models/model-1", "tenantId=tenant-test", "idem-update",
				`{"description":"updated","tenantId":"tenant-test"}`},
		},
		{
			name: "ActivateModel",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.ActivateModel(ctx, "model-1", "idem-activate")
			},
			want: wireRequest{http.MethodPost, "/proxy/ai/v1/models/model-1/activate", "tenantId=tenant-test", "idem-activate", ""},
		},
		{
			name: "DeployModel",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.DeployModel(ctx, map[string]any{"modelId": "model-1", "replicas": 2}, "idem-deploy")
			},
			want: wireRequest{http.MethodPost, "/proxy/ai/v1/models/deploy", "tenantId=tenant-test", "idem-deploy",
				`{"modelId":"model-1","replicas":2,"tenantId":"tenant-test"}`},
		},
		{
			name: "SubmitWorkload",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.SubmitWorkload(ctx, SubmitWorkloadRequest{ModelID: "model-1", Type: "inference-batch", InputRefs: []string{"object-1"}, OutputBucket: "results", EnclaveType: "nitro", Metadata: map[string]any{"priority": "high"}}, "idem-workload")
			},
			want: wireRequest{http.MethodPost, "/proxy/ai/v1/workloads", "tenantId=tenant-test", "idem-workload",
				`{"modelId":"model-1","type":"inference-batch","inputRefs":["object-1"],"outputBucket":"results","enclaveType":"nitro","metadata":{"priority":"high"},"tenantId":"tenant-test"}`},
		},
		{
			name:   "GetWorkload",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetWorkload(ctx, "workload-1") },
			want:   wireRequest{http.MethodGet, "/proxy/ai/v1/workloads/workload-1", "tenantId=tenant-test", "", ""},
		},
		{
			name:   "ListWorkloads",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.ListWorkloads(ctx, nil) },
			want:   wireRequest{http.MethodGet, "/proxy/ai/v1/workloads", "tenantId=tenant-test", "", ""},
		},
		{
			name: "CancelWorkload",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.CancelWorkload(ctx, "workload-1", "idem-cancel")
			},
			want: wireRequest{http.MethodPost, "/proxy/ai/v1/workloads/workload-1/cancel", "tenantId=tenant-test", "idem-cancel", ""},
		},
		{
			name: "InvokeInference",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.InvokeInference(ctx, InferenceRequest{ModelID: "model-1", Input: map[string]any{"text": "hello"}, Stream: true, Metadata: map[string]any{"trace": "t-1"}}, "idem-infer")
			},
			want: wireRequest{http.MethodPost, "/proxy/ai/v1/inference", "tenantId=tenant-test", "idem-infer",
				`{"modelId":"model-1","input":{"text":"hello"},"stream":true,"metadata":{"trace":"t-1"},"tenantId":"tenant-test"}`},
		},
		{
			name: "RegisterArtifact",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.RegisterArtifact(ctx, RegisterArtifactRequest{Name: "weights", Hash: "sha3-256:00ff", StorageID: "object-9", Type: "model-weights", Metadata: map[string]any{"size": 42}}, "idem-artifact")
			},
			want: wireRequest{http.MethodPost, "/proxy/ai/v1/artifacts", "tenantId=tenant-test", "idem-artifact",
				`{"name":"weights","hash":"sha3-256:00ff","storageId":"object-9","type":"model-weights","metadata":{"size":42},"tenantId":"tenant-test"}`},
		},
		{
			name: "Do",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.Do(ctx, http.MethodGet, "/monitoring/bias", nil, map[string]string{"modelId": "model-1"}, "")
			},
			want: wireRequest{http.MethodGet, "/proxy/ai/v1/monitoring/bias", "modelId=model-1&tenantId=tenant-test", "", ""},
		},
	})
}
