// Package qnsicore is the internal shared core for the QNSI Go SDK.
// It holds the Activator, error types, and HTTP plumbing that every
// submodule (vault, kms, audit, etc.) needs. The public `qnsi` package
// re-exports the user-facing types from here.
//
// External consumers should import the user-facing aliases from `qnsi`
// rather than reaching into this package.
package qnsicore

import "fmt"

// Error is the root type for all QNSI SDK errors.
type Error interface {
	error
	qnsiError()
}

type NetworkError struct {
	Op  string
	URL string
	Err error
}

func (e *NetworkError) Error() string {
	return fmt.Sprintf("qnsi: network error on %s %s: %v", e.Op, e.URL, e.Err)
}
func (e *NetworkError) Unwrap() error { return e.Err }
func (*NetworkError) qnsiError()      {}

type AuthError struct {
	Code    string
	Message string
}

func (e *AuthError) Error() string {
	if e.Code != "" {
		return fmt.Sprintf("qnsi: auth error (%s): %s", e.Code, e.Message)
	}
	return "qnsi: auth error: " + e.Message
}
func (*AuthError) qnsiError() {}

type APIError struct {
	StatusCode int
	Code       string
	Message    string
	Body       map[string]any
}

func (e *APIError) Error() string {
	if e.Code != "" {
		return fmt.Sprintf("qnsi: api error %d %s: %s", e.StatusCode, e.Code, e.Message)
	}
	return fmt.Sprintf("qnsi: api error %d: %s", e.StatusCode, e.Message)
}
func (*APIError) qnsiError() {}

type WebhookError struct {
	Reason string
}

func (e *WebhookError) Error() string { return "qnsi: webhook error: " + e.Reason }
func (*WebhookError) qnsiError()      {}
