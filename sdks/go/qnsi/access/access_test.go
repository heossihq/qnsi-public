package access

import (
	"context"
	"net/http"
	"testing"
)

func TestAccessWireContract(t *testing.T) {
	runContractCases(t, []contractCase{
		{
			name: "CreateRole",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.CreateRole(ctx, CreateRoleRequest{Name: "auditor", Description: "Reads audit events", Permissions: []string{"audit:read", "vault:read"}}, "idem-role")
			},
			want: wireRequest{http.MethodPost, "/proxy/access/v1/roles", "tenantId=tenant-test", "idem-role",
				`{"name":"auditor","description":"Reads audit events","permissions":["audit:read","vault:read"],"tenantId":"tenant-test"}`},
		},
		{
			name: "CreateRoleOmitsEmptyDescription",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.CreateRole(ctx, CreateRoleRequest{Name: "reader", Permissions: []string{}}, "")
			},
			want: wireRequest{http.MethodPost, "/proxy/access/v1/roles", "tenantId=tenant-test", "",
				`{"name":"reader","permissions":[],"tenantId":"tenant-test"}`},
		},
		{
			name:   "GetRole",
			invoke: func(ctx context.Context, c *Client) (any, error) { return c.GetRole(ctx, "role-1") },
			want:   wireRequest{http.MethodGet, "/proxy/access/v1/roles/role-1", "tenantId=tenant-test", "", ""},
		},
		{
			name: "ListRoles",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.ListRoles(ctx, map[string]string{"limit": "10", "cursor": ""})
			},
			want: wireRequest{http.MethodGet, "/proxy/access/v1/roles", "limit=10&tenantId=tenant-test", "", ""},
		},
		{
			name:      "DeleteRole",
			invoke:    func(ctx context.Context, c *Client) (any, error) { return nil, c.DeleteRole(ctx, "role-1") },
			want:      wireRequest{http.MethodDelete, "/proxy/access/v1/roles/role-1", "tenantId=tenant-test", "", ""},
			errorOnly: true,
		},
		{
			name: "AssignRole",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.AssignRole(ctx, AssignRoleRequest{RoleID: "role-1", SubjectID: "user-1", Scope: "tenant"}, "idem-assign")
			},
			want: wireRequest{http.MethodPost, "/proxy/access/v1/role-assignments", "tenantId=tenant-test", "idem-assign",
				`{"roleId":"role-1","subjectId":"user-1","scope":"tenant","tenantId":"tenant-test"}`},
		},
		{
			name: "RevokeRoleAssignment",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return nil, c.RevokeRoleAssignment(ctx, "assignment-1")
			},
			want:      wireRequest{http.MethodDelete, "/proxy/access/v1/role-assignments/assignment-1", "tenantId=tenant-test", "", ""},
			errorOnly: true,
		},
		{
			name: "CheckPermission",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.CheckPermission(ctx, CheckPermissionRequest{SubjectID: "user-1", Permission: "kms:sign", Scope: "key-1"})
			},
			want: wireRequest{http.MethodPost, "/proxy/access/v1/check", "tenantId=tenant-test", "",
				`{"subjectId":"user-1","permission":"kms:sign","scope":"key-1","tenantId":"tenant-test"}`},
		},
		{
			name: "Do",
			invoke: func(ctx context.Context, c *Client) (any, error) {
				return c.Do(ctx, http.MethodPatch, "/policies/policy-1", map[string]any{"enabled": true}, map[string]string{"dryRun": "true"}, "idem-do")
			},
			want: wireRequest{http.MethodPatch, "/proxy/access/v1/policies/policy-1", "dryRun=true&tenantId=tenant-test", "idem-do",
				`{"enabled":true,"tenantId":"tenant-test"}`},
		},
	})
}
