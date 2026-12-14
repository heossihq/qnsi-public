package qnsicore

import (
	"errors"
	"io"
	"testing"
)

func TestErrorMessages(t *testing.T) {
	cases := []struct {
		err  Error
		want string
	}{
		{&NetworkError{Op: "GET", URL: "https://api.example.invalid/x", Err: io.ErrUnexpectedEOF}, "qnsi: network error on GET https://api.example.invalid/x: unexpected EOF"},
		{&AuthError{Code: "INVALID_API_KEY", Message: "rejected"}, "qnsi: auth error (INVALID_API_KEY): rejected"},
		{&AuthError{Message: "rejected"}, "qnsi: auth error: rejected"},
		{&APIError{StatusCode: 404, Code: "NOT_FOUND", Message: "missing"}, "qnsi: api error 404 NOT_FOUND: missing"},
		{&APIError{StatusCode: 500, Message: "HTTP 500"}, "qnsi: api error 500: HTTP 500"},
		{&WebhookError{Reason: "bad signature"}, "qnsi: webhook error: bad signature"},
	}
	for _, c := range cases {
		if got := c.err.Error(); got != c.want {
			t.Errorf("Error() = %q, want %q", got, c.want)
		}
		c.err.qnsiError()
	}
	wrapped := &NetworkError{Err: io.ErrUnexpectedEOF}
	if !errors.Is(wrapped, io.ErrUnexpectedEOF) || wrapped.Unwrap() != io.ErrUnexpectedEOF {
		t.Fatal("NetworkError does not unwrap its cause")
	}
}

func TestParseAuthError(t *testing.T) {
	err := ParseAuthError(401, []byte(`{"code":"INVALID_API_KEY","message":"key revoked"}`))
	var auth *AuthError
	if !errors.As(err, &auth) || auth.Code != "INVALID_API_KEY" || auth.Message != "key revoked" {
		t.Fatalf("ParseAuthError = %#v", err)
	}
	err = ParseAuthError(403, []byte(`not json`))
	if !errors.As(err, &auth) || auth.Code != "" || auth.Message != "activation rejected (HTTP 403)" {
		t.Fatalf("ParseAuthError fallback = %#v", err)
	}
}

func TestParseAPIError(t *testing.T) {
	cases := []struct {
		body       string
		code, want string
	}{
		{`{"code":"RATE_LIMITED","message":"slow down"}`, "RATE_LIMITED", "slow down"},
		{`{"error":"Bad Request"}`, "", "Bad Request"},
		{`<html>`, "", "HTTP 429"},
	}
	for _, c := range cases {
		var api *APIError
		if err := ParseAPIError(429, []byte(c.body)); !errors.As(err, &api) || api.StatusCode != 429 || api.Code != c.code || api.Message != c.want {
			t.Errorf("ParseAPIError(%s) = %#v", c.body, err)
		}
	}
}
