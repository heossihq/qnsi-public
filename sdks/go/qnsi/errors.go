package qnsi

import "github.com/heossihq/qnsi-public/sdks/go/qnsi/internal/qnsicore"

// Error is the root type for all QNSI SDK errors.
type Error = qnsicore.Error

// NetworkError covers DNS, TLS, timeout, and connection failures reaching
// the QNSI edge gateway.
type NetworkError = qnsicore.NetworkError

// AuthError is returned when activation fails because the API key is
// rejected by billing-service.
type AuthError = qnsicore.AuthError

// APIError wraps a structured 4xx/5xx response from a QNSI service.
type APIError = qnsicore.APIError

// WebhookError is returned by VerifyWebhook when a delivery fails header,
// trusted-key, ML-DSA-65 signature, replay-protection, or body-shape checks.
type WebhookError = qnsicore.WebhookError
