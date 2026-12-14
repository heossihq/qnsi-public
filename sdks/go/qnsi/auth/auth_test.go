package auth

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/heossihq/qnsi-public/sdks/go/qnsi/internal/qnsicore"
)

// authRequest is what the httptest edge gateway observed on the wire.
type authRequest struct {
	Method, Path, Query, Authorization, Tenant, Body string
}

type authReply struct {
	status int
	body   string
}

// authServer routes "METHOD /path" to a configured reply and records every
// request. Unrouted requests fail the test.
type authServer struct {
	t        *testing.T
	mu       sync.Mutex
	routes   map[string]authReply
	requests []authRequest
}

func newAuthClient(t *testing.T, routes map[string]authReply) (*Client, *authServer) {
	t.Helper()
	s := &authServer{t: t, routes: routes}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body := ""
		if len(raw) > 0 {
			var decoded any
			if err := json.Unmarshal(raw, &decoded); err != nil {
				t.Errorf("non-JSON body: %s", raw)
			}
			canonical, _ := json.Marshal(decoded)
			body = string(canonical)
		}
		if r.Header.Get("content-type") != "application/json" || r.Header.Get("accept") != "application/json" || !strings.HasPrefix(r.Header.Get("user-agent"), "qnsi-go/") {
			t.Errorf("%s %s: SDK headers missing: %v", r.Method, r.URL.Path, r.Header)
		}
		s.mu.Lock()
		s.requests = append(s.requests, authRequest{r.Method, r.URL.EscapedPath(), r.URL.RawQuery, r.Header.Get("authorization"), r.Header.Get("x-qnsi-tenant-id"), body})
		reply, ok := s.routes[r.Method+" "+r.URL.EscapedPath()]
		s.mu.Unlock()
		if !ok {
			t.Errorf("unrouted request %s %s", r.Method, r.URL.EscapedPath())
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.WriteHeader(reply.status)
		_, _ = io.WriteString(w, reply.body)
	}))
	t.Cleanup(server.Close)
	activator, err := qnsicore.NewActivator("test-api-key", server.URL, time.Second, server.Client())
	if err != nil {
		t.Fatal(err)
	}
	return New(activator, server.Client(), time.Second), s
}

func (s *authServer) seen() []authRequest {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]authRequest(nil), s.requests...)
}

func (s *authServer) route(key string, reply authReply) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.routes[key] = reply
}

func canonical(t *testing.T, raw string) string {
	t.Helper()
	var decoded any
	if err := json.Unmarshal([]byte(raw), &decoded); err != nil {
		t.Fatal(err)
	}
	out, _ := json.Marshal(decoded)
	return string(out)
}

func expectRequests(t *testing.T, s *authServer, want ...authRequest) {
	t.Helper()
	for i := range want {
		if want[i].Body != "" {
			want[i].Body = canonical(t, want[i].Body)
		}
	}
	if got := s.seen(); !reflect.DeepEqual(got, want) {
		t.Fatalf("wire requests:\n got %#v\nwant %#v", got, want)
	}
}

func expectAPIError(t *testing.T, err error, status int, code string) {
	t.Helper()
	var api *qnsicore.APIError
	if !errors.As(err, &api) || api.StatusCode != status || api.Code != code {
		t.Fatalf("error = %#v, want API %d %s", err, status, code)
	}
}

const activeSession = `{"user":{"id":"user-1","tenantId":"tenant-a","status":"active"}}`

func loggedIn(t *testing.T, routes map[string]authReply) (*Client, *authServer) {
	t.Helper()
	routes["POST /edge/auth/login"] = authReply{200, `{"accessToken":"access-1","refreshToken":{"token":"refresh-1"}}`}
	client, server := newAuthClient(t, routes)
	if _, err := client.Login(context.Background(), LoginRequest{Email: "user@example.test", Password: "test-password", TenantID: "tenant-a"}); err != nil {
		t.Fatal(err)
	}
	server.mu.Lock()
	server.requests = nil
	server.mu.Unlock()
	return client, server
}

func TestTokenString(t *testing.T) {
	cases := []struct {
		value any
		want  string
	}{
		{"bare", "bare"},
		{map[string]any{"token": "wrapped"}, "wrapped"},
		{map[string]any{"token": 5}, ""},
		{map[string]any{}, ""},
		{7.0, ""},
		{nil, ""},
	}
	for _, c := range cases {
		if got := tokenString(c.value); got != c.want {
			t.Errorf("tokenString(%#v) = %q, want %q", c.value, got, c.want)
		}
	}
}

func TestLoginCachesSessionAndReturnsBody(t *testing.T) {
	client, server := newAuthClient(t, map[string]authReply{
		"POST /edge/auth/login": {200, `{"accessToken":{"token":"access-1"},"refreshToken":"refresh-1","expiresIn":900}`},
	})
	if client.GetSession() != nil {
		t.Fatal("session exists before login")
	}
	body, err := client.Login(context.Background(), LoginRequest{Email: "user@example.test", Password: "test-password", TenantID: "tenant-a"})
	if err != nil || body["expiresIn"] != float64(900) {
		t.Fatalf("Login = %v, %v", body, err)
	}
	expectRequests(t, server, authRequest{http.MethodPost, "/edge/auth/login", "", "", "", `{"email":"user@example.test","password":"test-password","tenantId":"tenant-a"}`})
	session := client.GetSession()
	if !reflect.DeepEqual(session, &Session{AccessToken: "access-1", RefreshToken: "refresh-1", TenantID: "tenant-a"}) {
		t.Fatalf("session = %#v", session)
	}
	session.AccessToken = "mutated"
	if client.GetSession().AccessToken != "access-1" {
		t.Fatal("GetSession exposed the cached session for mutation")
	}
}

func TestLoginWithoutAccessTokenOrWithRejectionCachesNothing(t *testing.T) {
	client, _ := newAuthClient(t, map[string]authReply{
		"POST /edge/auth/login": {200, `{"mfaRequired":true,"challengeId":"challenge-1"}`},
	})
	body, err := client.Login(context.Background(), LoginRequest{Email: "user@example.test", Password: "test-password", TenantID: "tenant-a"})
	if err != nil || body["mfaRequired"] != true || client.GetSession() != nil {
		t.Fatalf("MFA login = %v, %v, session %#v", body, err, client.GetSession())
	}
	client, _ = newAuthClient(t, map[string]authReply{
		"POST /edge/auth/login": {401, `{"code":"INVALID_CREDENTIALS","message":"invalid"}`},
	})
	body, err = client.Login(context.Background(), LoginRequest{Email: "user@example.test", Password: "wrong", TenantID: "tenant-a"})
	expectAPIError(t, err, 401, "INVALID_CREDENTIALS")
	if body != nil || client.GetSession() != nil {
		t.Fatal("rejected login cached a session")
	}
}

func TestRefreshToken(t *testing.T) {
	t.Run("updates-cached-session", func(t *testing.T) {
		client, server := loggedIn(t, map[string]authReply{
			"POST /edge/auth/token/refresh": {200, `{"accessToken":"access-2","refreshToken":"refresh-2"}`},
		})
		if _, err := client.RefreshToken(context.Background(), "refresh-1"); err != nil {
			t.Fatal(err)
		}
		expectRequests(t, server, authRequest{http.MethodPost, "/edge/auth/token/refresh", "", "", "", `{"refreshToken":"refresh-1"}`})
		if got := client.GetSession(); !reflect.DeepEqual(got, &Session{"access-2", "refresh-2", "tenant-a"}) {
			t.Fatalf("session = %#v", got)
		}
		server.route("POST /edge/auth/token/refresh", authReply{200, `{"accessToken":"access-3"}`})
		if _, err := client.RefreshToken(context.Background(), "refresh-2"); err != nil {
			t.Fatal(err)
		}
		if got := client.GetSession(); !reflect.DeepEqual(got, &Session{"access-3", "refresh-2", "tenant-a"}) {
			t.Fatalf("refresh token without rotation = %#v", got)
		}
		server.route("POST /edge/auth/token/refresh", authReply{200, `{"status":"unchanged"}`})
		if body, err := client.RefreshToken(context.Background(), "refresh-2"); err != nil || body["status"] != "unchanged" {
			t.Fatalf("RefreshToken = %v, %v", body, err)
		}
		if got := client.GetSession(); got.AccessToken != "access-3" {
			t.Fatalf("session changed without a new access token: %#v", got)
		}
	})
	t.Run("without-session", func(t *testing.T) {
		client, _ := newAuthClient(t, map[string]authReply{
			"POST /edge/auth/token/refresh": {200, `{"accessToken":"access-2"}`},
		})
		if body, err := client.RefreshToken(context.Background(), "refresh-x"); err != nil || body["accessToken"] != "access-2" || client.GetSession() != nil {
			t.Fatalf("RefreshToken without session = %v, %v, %#v", body, err, client.GetSession())
		}
	})
	t.Run("rejected", func(t *testing.T) {
		client, _ := loggedIn(t, map[string]authReply{
			"POST /edge/auth/token/refresh": {401, `{"code":"REFRESH_REVOKED","message":"revoked"}`},
		})
		body, err := client.RefreshToken(context.Background(), "refresh-1")
		expectAPIError(t, err, 401, "REFRESH_REVOKED")
		if body != nil || client.GetSession().AccessToken != "access-1" {
			t.Fatal("rejected refresh changed the session")
		}
	})
}

func TestSessionOperationsRequireLogin(t *testing.T) {
	client, server := newAuthClient(t, map[string]authReply{})
	ctx := context.Background()
	calls := map[string]func() error{
		"Revoke":           func() error { return client.Revoke(ctx, "refresh-1") },
		"MfaChallenge":     func() error { _, err := client.MfaChallenge(ctx, nil); return err },
		"MfaVerify":        func() error { _, err := client.MfaVerify(ctx, nil); return err },
		"EvaluateRisk":     func() error { _, err := client.EvaluateRisk(ctx, nil); return err },
		"ListRiskPolicies": func() error { _, err := client.ListRiskPolicies(ctx); return err },
		"RegisterPasskeyStart": func() error {
			_, err := client.RegisterPasskeyStart(ctx, PasskeyRegistrationRequest{UserID: "user-1", TenantID: "tenant-a"})
			return err
		},
		"ListPasskeys":  func() error { _, err := client.ListPasskeys(ctx, "user-1", "tenant-a"); return err },
		"DeletePasskey": func() error { return client.DeletePasskey(ctx, "credential-1", "user-1", "tenant-a") },
		"CompleteOIDCLink": func() error {
			_, err := client.CompleteOIDC(ctx, OIDCCallbackRequest{ProviderID: "idp", Code: "code", State: "state", LinkMode: true}, "tenant-a")
			return err
		},
	}
	for name, call := range calls {
		if err := call(); err == nil || err.Error() != "qnsi: not logged in - call auth.Login first" {
			t.Errorf("%s without session = %v", name, err)
		}
	}
	if got := server.seen(); len(got) != 0 {
		t.Fatalf("requests sent without a session: %#v", got)
	}
}

func TestSessionAuthenticatedOperations(t *testing.T) {
	client, server := loggedIn(t, map[string]authReply{
		"POST /auth/token/revoke":  {204, ``},
		"POST /auth/mfa/challenge": {200, `{"challengeId":"challenge-1"}`},
		"POST /auth/mfa/verify":    {200, `{"verified":true}`},
		"POST /auth/risk/evaluate": {200, `{"score":12}`},
		"GET /auth/risk/policies":  {200, `{"policies":[]}`},
	})
	ctx := context.Background()
	if err := client.Revoke(ctx, "refresh-1"); err != nil {
		t.Fatal(err)
	}
	if body, err := client.MfaChallenge(ctx, map[string]any{"method": "totp"}); err != nil || body["challengeId"] != "challenge-1" {
		t.Fatalf("MfaChallenge = %v, %v", body, err)
	}
	if body, err := client.MfaVerify(ctx, map[string]any{"challengeId": "challenge-1", "code": "123456"}); err != nil || body["verified"] != true {
		t.Fatalf("MfaVerify = %v, %v", body, err)
	}
	if body, err := client.EvaluateRisk(ctx, map[string]any{"ip": "203.0.113.5"}); err != nil || body["score"] != float64(12) {
		t.Fatalf("EvaluateRisk = %v, %v", body, err)
	}
	if body, err := client.ListRiskPolicies(ctx); err != nil || body["policies"] == nil {
		t.Fatalf("ListRiskPolicies = %v, %v", body, err)
	}
	bearer := "Bearer access-1"
	expectRequests(t, server,
		authRequest{http.MethodPost, "/auth/token/revoke", "", bearer, "tenant-a", `{"token":"refresh-1"}`},
		authRequest{http.MethodPost, "/auth/mfa/challenge", "", bearer, "tenant-a", `{"method":"totp"}`},
		authRequest{http.MethodPost, "/auth/mfa/verify", "", bearer, "tenant-a", `{"challengeId":"challenge-1","code":"123456"}`},
		authRequest{http.MethodPost, "/auth/risk/evaluate", "", bearer, "tenant-a", `{"ip":"203.0.113.5"}`},
		authRequest{http.MethodGet, "/auth/risk/policies", "", bearer, "tenant-a", ""},
	)
	server.route("POST /auth/token/revoke", authReply{403, `{"code":"FORBIDDEN","message":"no"}`})
	expectAPIError(t, client.Revoke(ctx, "refresh-1"), 403, "FORBIDDEN")
}

func TestPasskeyRegistrationIsTenantScoped(t *testing.T) {
	client, server := loggedIn(t, map[string]authReply{
		"POST /proxy/auth/webauthn/register/start":    {200, `{"challengeId":"reg-1","options":{}}`},
		"POST /proxy/auth/webauthn/register/complete": {200, `{"credentialId":"credential-1"}`},
	})
	ctx := context.Background()
	if body, err := client.RegisterPasskeyStart(ctx, PasskeyRegistrationRequest{UserID: "user-1", TenantID: "tenant-a"}); err != nil || body["challengeId"] != "reg-1" {
		t.Fatalf("RegisterPasskeyStart = %v, %v", body, err)
	}
	response := map[string]any{"id": "credential-1", "type": "public-key"}
	if body, err := client.RegisterPasskeyComplete(ctx, PasskeyRegistrationCompleteRequest{UserID: "user-1", TenantID: "tenant-a", ChallengeID: "reg-1", Response: response}); err != nil || body["credentialId"] != "credential-1" {
		t.Fatalf("RegisterPasskeyComplete = %v, %v", body, err)
	}
	for _, tenant := range []string{"tenant-b", ""} {
		if _, err := client.RegisterPasskeyStart(ctx, PasskeyRegistrationRequest{UserID: "user-1", TenantID: tenant}); err == nil || err.Error() != "qnsi: requested tenant does not match the current session" {
			t.Fatalf("tenant %q accepted: %v", tenant, err)
		}
	}
	expectRequests(t, server,
		authRequest{http.MethodPost, "/proxy/auth/webauthn/register/start", "", "Bearer access-1", "tenant-a", `{"userId":"user-1","tenantId":"tenant-a"}`},
		authRequest{http.MethodPost, "/proxy/auth/webauthn/register/complete", "", "Bearer access-1", "tenant-a", `{"userId":"user-1","tenantId":"tenant-a","challengeId":"reg-1","response":{"id":"credential-1","type":"public-key"}}`},
	)
}

func TestPasskeyCredentialManagement(t *testing.T) {
	client, server := loggedIn(t, map[string]authReply{
		"GET /proxy/auth/webauthn/credentials/user%2F1":          {200, `{"credentials":[{"id":"credential/1"}]}`},
		"DELETE /proxy/auth/webauthn/credentials/credential%2F1": {204, ``},
	})
	ctx := context.Background()
	if body, err := client.ListPasskeys(ctx, "user/1", "tenant-a"); err != nil || body["credentials"] == nil {
		t.Fatalf("ListPasskeys = %v, %v", body, err)
	}
	if err := client.DeletePasskey(ctx, "credential/1", "user/1", "tenant-a"); err != nil {
		t.Fatal(err)
	}
	expectRequests(t, server,
		authRequest{http.MethodGet, "/proxy/auth/webauthn/credentials/user%2F1", "tenantId=tenant-a", "Bearer access-1", "tenant-a", ""},
		authRequest{http.MethodDelete, "/proxy/auth/webauthn/credentials/credential%2F1", "tenantId=tenant-a&userId=user%2F1", "Bearer access-1", "tenant-a", ""},
	)
	for _, invalid := range []string{"", "   ", ".", ".."} {
		if _, err := client.ListPasskeys(ctx, invalid, "tenant-a"); err == nil || err.Error() != "qnsi: a nonempty resource identifier is required" {
			t.Fatalf("ListPasskeys(%q) = %v", invalid, err)
		}
		if err := client.DeletePasskey(ctx, invalid, "user-1", "tenant-a"); err == nil || err.Error() != "qnsi: a nonempty resource identifier is required" {
			t.Fatalf("DeletePasskey(%q) = %v", invalid, err)
		}
	}
	if err := client.DeletePasskey(ctx, "credential-1", "user-1", "tenant-b"); err == nil {
		t.Fatal("cross-tenant credential deletion was sent")
	}
	if len(server.seen()) != 2 {
		t.Fatal("an invalid passkey request reached the network")
	}
}

func TestPasskeyAuthentication(t *testing.T) {
	routes := map[string]authReply{
		"POST /proxy/auth/webauthn/authenticate/start":    {200, `{"challengeId":"auth-1"}`},
		"POST /proxy/auth/webauthn/authenticate/complete": {200, `{"verified":true,"accessToken":"access-p","refreshToken":"refresh-p"}`},
		"GET /proxy/auth/session":                         {200, activeSession},
	}
	client, server := newAuthClient(t, routes)
	ctx := context.Background()
	if body, err := client.AuthenticatePasskeyStart(ctx, PasskeyAuthenticationRequest{Email: "user@example.test", TenantID: "tenant-a"}); err != nil || body["challengeId"] != "auth-1" {
		t.Fatalf("AuthenticatePasskeyStart = %v, %v", body, err)
	}
	request := PasskeyAuthenticationCompleteRequest{UserID: "user-1", TenantID: "tenant-a", ChallengeID: "auth-1", Response: map[string]any{"id": "credential-1"}}
	if body, err := client.AuthenticatePasskeyComplete(ctx, request); err != nil || body["verified"] != true {
		t.Fatalf("AuthenticatePasskeyComplete = %v, %v", body, err)
	}
	if got := client.GetSession(); !reflect.DeepEqual(got, &Session{"access-p", "refresh-p", "tenant-a"}) {
		t.Fatalf("session = %#v", got)
	}
	expectRequests(t, server,
		authRequest{http.MethodPost, "/proxy/auth/webauthn/authenticate/start", "", "", "", `{"email":"user@example.test","tenantId":"tenant-a"}`},
		authRequest{http.MethodPost, "/proxy/auth/webauthn/authenticate/complete", "", "", "", `{"userId":"user-1","tenantId":"tenant-a","challengeId":"auth-1","response":{"id":"credential-1"}}`},
		authRequest{http.MethodGet, "/proxy/auth/session", "", "Bearer access-p", "tenant-a", ""},
	)

	failures := []struct {
		name     string
		complete authReply
		session  authReply
		message  string
		status   int
	}{
		{"rejected", authReply{400, `{"code":"CHALLENGE_EXPIRED","message":"expired"}`}, authReply{200, activeSession}, "", 400},
		{"unverified", authReply{200, `{"verified":false,"accessToken":"access-x"}`}, authReply{200, activeSession}, "qnsi: passkey authentication did not return a valid verification result", 0},
		{"verification-missing", authReply{200, `{"accessToken":"access-x"}`}, authReply{200, activeSession}, "qnsi: passkey authentication did not return a valid verification result", 0},
		{"no-token", authReply{200, `{"verified":true}`}, authReply{200, activeSession}, "qnsi: access token and expected tenant are required", 0},
		{"authority-mismatch", authReply{200, `{"verified":true,"accessToken":"access-x"}`}, authReply{200, `{"user":{"id":"user-9","tenantId":"tenant-z","status":"active"}}`}, "qnsi: current human authority does not match the expected tenant", 0},
	}
	for _, f := range failures {
		t.Run(f.name, func(t *testing.T) {
			client, _ := newAuthClient(t, map[string]authReply{
				"POST /proxy/auth/webauthn/authenticate/complete": f.complete,
				"GET /proxy/auth/session":                         f.session,
			})
			body, err := client.AuthenticatePasskeyComplete(ctx, request)
			if f.status != 0 {
				expectAPIError(t, err, f.status, "CHALLENGE_EXPIRED")
			} else if err == nil || err.Error() != f.message {
				t.Fatalf("error = %v, want %s", err, f.message)
			}
			if body != nil || client.GetSession() != nil {
				t.Fatal("failed passkey authentication installed a session")
			}
		})
	}
}

func TestFederationDiscoveryAndStart(t *testing.T) {
	client, server := newAuthClient(t, map[string]authReply{
		"GET /proxy/auth/federation/public/providers": {200, `{"providers":[{"id":"idp-1"}]}`},
		"POST /proxy/auth/federation/public/start":    {200, `{"authorizationUrl":"https://idp.example.test/authorize","state":"state-1"}`},
	})
	ctx := context.Background()
	if body, err := client.DiscoverFederationProviders(ctx, "tenant-a"); err != nil || body["providers"] == nil {
		t.Fatalf("DiscoverFederationProviders = %v, %v", body, err)
	}
	body, err := client.StartFederation(ctx, FederationStartRequest{ProviderID: "idp-1", RedirectURI: "https://app.example.test/callback", LoginHint: "user@example.test", RelayState: "relay-1"})
	if err != nil || body["authorizationUrl"] != "https://idp.example.test/authorize" {
		t.Fatalf("StartFederation = %v, %v", body, err)
	}
	expectRequests(t, server,
		authRequest{http.MethodGet, "/proxy/auth/federation/public/providers", "tenantId=tenant-a", "", "", ""},
		authRequest{http.MethodPost, "/proxy/auth/federation/public/start", "", "", "", `{"providerId":"idp-1","redirectUri":"https://app.example.test/callback","loginHint":"user@example.test","relayState":"relay-1"}`},
	)
}

func TestCompleteOIDCSignIn(t *testing.T) {
	callback := OIDCCallbackRequest{ProviderID: "idp-1", Code: "code-1", State: "state-1"}
	ctx := context.Background()
	client, server := newAuthClient(t, map[string]authReply{
		"POST /proxy/auth/federation/oidc/callback": {200, `{"accessToken":"access-o","refreshToken":"refresh-o"}`},
		"GET /proxy/auth/session":                   {200, activeSession},
	})
	if _, err := client.CompleteOIDC(ctx, callback, ""); err == nil || err.Error() != "qnsi: expected tenant is required" {
		t.Fatalf("missing expected tenant = %v", err)
	}
	if body, err := client.CompleteOIDC(ctx, callback, "tenant-a"); err != nil || body["accessToken"] != "access-o" {
		t.Fatalf("CompleteOIDC = %v, %v", body, err)
	}
	if got := client.GetSession(); !reflect.DeepEqual(got, &Session{"access-o", "refresh-o", "tenant-a"}) {
		t.Fatalf("session = %#v", got)
	}
	expectRequests(t, server,
		authRequest{http.MethodPost, "/proxy/auth/federation/oidc/callback", "", "", "", `{"providerId":"idp-1","code":"code-1","state":"state-1"}`},
		authRequest{http.MethodGet, "/proxy/auth/session", "", "Bearer access-o", "tenant-a", ""},
	)

	client, _ = newAuthClient(t, map[string]authReply{
		"POST /proxy/auth/federation/oidc/callback": {400, `{"code":"STATE_MISMATCH","message":"state"}`},
	})
	body, err := client.CompleteOIDC(ctx, callback, "tenant-a")
	expectAPIError(t, err, 400, "STATE_MISMATCH")
	if body != nil || client.GetSession() != nil {
		t.Fatal("rejected callback installed a session")
	}

	client, _ = newAuthClient(t, map[string]authReply{
		"POST /proxy/auth/federation/oidc/callback": {200, `{"accessToken":"access-o"}`},
		"GET /proxy/auth/session":                   {200, `{"user":{"id":"user-1","tenantId":"tenant-a","status":"suspended"}}`},
	})
	if body, err := client.CompleteOIDC(ctx, callback, "tenant-a"); body != nil || err == nil || err.Error() != "qnsi: current human authority does not match the expected tenant" || client.GetSession() != nil {
		t.Fatalf("suspended authority = %v, %v", body, err)
	}
}

func TestCompleteOIDCLinkMode(t *testing.T) {
	link := OIDCCallbackRequest{ProviderID: "idp-1", Code: "code-1", State: "state-1", LinkMode: true}
	ctx := context.Background()
	client, server := loggedIn(t, map[string]authReply{
		"POST /proxy/auth/federation/oidc/callback": {200, `{"linked":true,"accessToken":"ignored"}`},
	})
	if _, err := client.CompleteOIDC(ctx, link, "tenant-b"); err == nil || err.Error() != "qnsi: linking tenant does not match the current session" {
		t.Fatalf("cross-tenant link = %v", err)
	}
	if body, err := client.CompleteOIDC(ctx, link, "tenant-a"); err != nil || body["linked"] != true {
		t.Fatalf("link = %v, %v", body, err)
	}
	if got := client.GetSession(); got.AccessToken != "access-1" {
		t.Fatalf("link mode replaced the session: %#v", got)
	}
	expectRequests(t, server,
		authRequest{http.MethodPost, "/proxy/auth/federation/oidc/callback", "", "Bearer access-1", "", `{"providerId":"idp-1","code":"code-1","state":"state-1","linkMode":true}`},
	)
}

func TestAdoptSessionVerifiesHumanAuthority(t *testing.T) {
	ctx := context.Background()
	for _, session := range []Session{{TenantID: "tenant-a"}, {AccessToken: "access-1"}, {AccessToken: "  ", TenantID: "tenant-a"}} {
		client, server := newAuthClient(t, map[string]authReply{})
		if err := client.AdoptSession(ctx, session); err == nil || err.Error() != "qnsi: access token and expected tenant are required" {
			t.Fatalf("AdoptSession(%#v) = %v", session, err)
		}
		if len(server.seen()) != 0 {
			t.Fatal("incomplete session was sent to the backend")
		}
	}
	rejections := []struct {
		reply   authReply
		message string
	}{
		{authReply{200, `{}`}, "qnsi: current human authority does not match the expected tenant"},
		{authReply{200, `{"user":"user-1"}`}, "qnsi: current human authority does not match the expected tenant"},
		{authReply{200, `{"user":{"id":"user-1","tenantId":"tenant-b","status":"active"}}`}, "qnsi: current human authority does not match the expected tenant"},
		{authReply{200, `{"user":{"id":"user-1","tenantId":"tenant-a","status":"disabled"}}`}, "qnsi: current human authority does not match the expected tenant"},
		{authReply{200, `{"user":{"tenantId":"tenant-a","status":"active"}}`}, "qnsi: current human authority has no account binding"},
		{authReply{200, `{"user":{"id":" ","tenantId":"tenant-a","status":"active"}}`}, "qnsi: current human authority has no account binding"},
	}
	for _, r := range rejections {
		client, _ := newAuthClient(t, map[string]authReply{"GET /proxy/auth/session": r.reply})
		if err := client.AdoptSession(ctx, Session{AccessToken: "access-1", TenantID: "tenant-a"}); err == nil || err.Error() != r.message || client.GetSession() != nil {
			t.Fatalf("%s: AdoptSession = %v", r.reply.body, err)
		}
	}
	client, _ := newAuthClient(t, map[string]authReply{"GET /proxy/auth/session": {401, `{"code":"TOKEN_EXPIRED","message":"expired"}`}})
	expectAPIError(t, client.AdoptSession(ctx, Session{AccessToken: "access-1", TenantID: "tenant-a"}), 401, "TOKEN_EXPIRED")
	if client.GetSession() != nil {
		t.Fatal("expired token was adopted")
	}

	client, server := newAuthClient(t, map[string]authReply{"GET /proxy/auth/session": {200, activeSession}})
	adopted := Session{AccessToken: "access-1", RefreshToken: "refresh-1", TenantID: "tenant-a"}
	if err := client.AdoptSession(ctx, adopted); err != nil {
		t.Fatal(err)
	}
	adopted.AccessToken = "mutated"
	if got := client.GetSession(); !reflect.DeepEqual(got, &Session{"access-1", "refresh-1", "tenant-a"}) {
		t.Fatalf("adopted session = %#v", got)
	}
	expectRequests(t, server, authRequest{http.MethodGet, "/proxy/auth/session", "", "Bearer access-1", "tenant-a", ""})
}
