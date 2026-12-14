package qnsi

import (
	"bytes"
	"crypto/mldsa"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

// QNSI signs every webhook delivery with ML-DSA-65 (FIPS 204, pure mode,
// empty context). The signed message is the UTF-8 encoding of
//
//	"qnsi-webhook-v1" LF <X-QNSI-Webhook-Id> LF <X-QNSI-Webhook-Timestamp> LF
//
// followed by the raw request body bytes. Verification uses the Go standard
// library's crypto/mldsa package, so receivers need no cgo or native library.
const (
	// WebhookSignatureAlgorithm is the only signature algorithm QNSI uses
	// for webhook deliveries.
	WebhookSignatureAlgorithm = "ML-DSA-65"
	// WebhookSignatureVersion is the domain-separation prefix of the
	// signed message.
	WebhookSignatureVersion = "qnsi-webhook-v1"
	// DefaultWebhookKeyID is the key id of the production webhook signing
	// key embedded in this SDK.
	DefaultWebhookKeyID = "qnsi-webhook-2026-12"
	// MaxWebhookSkew is the default replay-protection window.
	MaxWebhookSkew = 5 * time.Minute
)

// Webhook request header names. HTTP header names are case-insensitive;
// http.Header.Get canonicalizes them.
const (
	HeaderWebhookID        = "X-QNSI-Webhook-Id"
	HeaderWebhookTimestamp = "X-QNSI-Webhook-Timestamp"
	HeaderWebhookEventType = "X-QNSI-Event-Type"
	HeaderSignatureKeyID   = "X-QNSI-Signature-Key-Id"
	HeaderSignature        = "X-QNSI-Signature"
)

const (
	signaturePrefix       = WebhookSignatureAlgorithm + "="
	webhookSignatureBytes = 3309
)

// defaultWebhookPublicKey is the raw 1952-byte ML-DSA-65 public key of the
// production signing key DefaultWebhookKeyID. Its SHA3-256 is
// 13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5.
//
//go:embed webhook-keys/qnsi-webhook-2026-12.pub
var defaultWebhookPublicKey []byte

// DefaultWebhookKeys returns a fresh copy of the trusted key set used when
// WebhookVerifyOptions.TrustedKeys is nil: exactly one entry, the production
// key DefaultWebhookKeyID mapped to its raw ML-DSA-65 public key bytes.
func DefaultWebhookKeys() map[string][]byte {
	return map[string][]byte{DefaultWebhookKeyID: bytes.Clone(defaultWebhookPublicKey)}
}

// WebhookVerifyOptions configures VerifyWebhook. The zero value trusts only
// the embedded production key, allows MaxWebhookSkew of clock skew, and
// uses the current time.
type WebhookVerifyOptions struct {
	// TrustedKeys maps a key id to a raw 1952-byte ML-DSA-65 public key.
	// When nil, DefaultWebhookKeys() is used. When non-nil, ONLY these keys
	// are trusted; the default set is not merged in. An empty non-nil map
	// trusts nothing.
	TrustedKeys map[string][]byte
	// MaxSkew bounds |now - timestamp|. Zero means MaxWebhookSkew; a
	// negative value is rejected.
	MaxSkew time.Duration
	// Now is the reference time for the skew check. Zero means time.Now().
	Now time.Time
}

// WebhookEvent is a verified QNSI webhook delivery.
type WebhookEvent struct {
	// WebhookID is the delivery id from X-QNSI-Webhook-Id. It is stable
	// across retries; use it for de-duplication.
	WebhookID  string
	EventID    string
	EventType  string
	OccurredAt string
	TenantID   string
	APIVersion string
	// Payload is the event payload object ({} when absent).
	Payload map[string]any
	// KeyID is the id of the trusted key that verified the signature.
	KeyID string
}

func webhookError(reason string) error {
	return &WebhookError{Reason: reason}
}

// VerifyWebhook verifies a QNSI webhook delivery and returns the typed
// event. body must be the raw request body exactly as received; header is
// the request's headers. Every failure is a *WebhookError and nothing in the
// body is trusted until the ML-DSA-65 signature has verified.
//
// Checks, in order: all of X-QNSI-Webhook-Id, X-QNSI-Webhook-Timestamp,
// X-QNSI-Signature and X-QNSI-Signature-Key-Id are present; the key id is
// trusted; the signature header is "ML-DSA-65=" plus standard base64 of a
// 3309-byte signature; the timestamp is RFC 3339 and within MaxSkew of now;
// the signature verifies; the body is a JSON object with string event_type
// and event_id, and event_type equals X-QNSI-Event-Type when that header is
// present.
func VerifyWebhook(body []byte, header http.Header, opts *WebhookVerifyOptions) (*WebhookEvent, error) {
	var o WebhookVerifyOptions
	if opts != nil {
		o = *opts
	}

	webhookID := header.Get(HeaderWebhookID)
	timestamp := header.Get(HeaderWebhookTimestamp)
	signatureHeader := header.Get(HeaderSignature)
	keyID := header.Get(HeaderSignatureKeyID)
	switch {
	case webhookID == "":
		return nil, webhookError("missing " + HeaderWebhookID + " header")
	case timestamp == "":
		return nil, webhookError("missing " + HeaderWebhookTimestamp + " header")
	case signatureHeader == "":
		return nil, webhookError("missing " + HeaderSignature + " header")
	case keyID == "":
		return nil, webhookError("missing " + HeaderSignatureKeyID + " header")
	}

	keys := o.TrustedKeys
	if keys == nil {
		keys = DefaultWebhookKeys()
	}
	rawKey, ok := keys[keyID]
	if !ok {
		return nil, webhookError("unknown signing key id " + keyID)
	}

	encoded, ok := strings.CutPrefix(signatureHeader, signaturePrefix)
	if !ok {
		return nil, webhookError("signature header must start with '" + signaturePrefix + "'")
	}
	signature, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil, webhookError("signature is not valid base64")
	}
	if len(signature) != webhookSignatureBytes {
		return nil, webhookError("signature must be 3309 bytes")
	}

	maxSkew := o.MaxSkew
	if maxSkew < 0 {
		return nil, webhookError("max skew must not be negative")
	}
	if maxSkew == 0 {
		maxSkew = MaxWebhookSkew
	}
	ts, err := time.Parse(time.RFC3339Nano, timestamp)
	if err != nil {
		return nil, webhookError("timestamp header is not RFC 3339")
	}
	now := o.Now
	if now.IsZero() {
		now = time.Now()
	}
	delta := now.Sub(ts)
	if delta > maxSkew {
		return nil, webhookError("timestamp is too old")
	}
	if -delta > maxSkew {
		return nil, webhookError("timestamp is in the future")
	}

	publicKey, err := mldsa.NewPublicKey(mldsa.MLDSA65(), rawKey)
	if err != nil {
		return nil, webhookError("trusted key " + keyID + " is not a valid ML-DSA-65 public key")
	}
	message := make([]byte, 0, len(WebhookSignatureVersion)+len(webhookID)+len(timestamp)+3+len(body))
	message = append(message, WebhookSignatureVersion+"\n"+webhookID+"\n"+timestamp+"\n"...)
	message = append(message, body...)
	if err := mldsa.Verify(publicKey, message, signature, nil); err != nil {
		return nil, webhookError("signature mismatch")
	}

	var raw map[string]any
	if err := json.Unmarshal(body, &raw); err != nil || raw == nil {
		return nil, webhookError("body is not a JSON object")
	}
	eventType, _ := raw["event_type"].(string)
	if eventType == "" {
		return nil, webhookError("missing event_type")
	}
	eventID, _ := raw["event_id"].(string)
	if eventID == "" {
		return nil, webhookError("missing event_id")
	}
	if headerType := header.Get(HeaderWebhookEventType); headerType != "" && headerType != eventType {
		return nil, webhookError("event_type does not match " + HeaderWebhookEventType + " header")
	}
	payload, _ := raw["payload"].(map[string]any)
	if payload == nil {
		payload = map[string]any{}
	}
	occurredAt, _ := raw["occurred_at"].(string)
	tenantID, _ := raw["tenant_id"].(string)
	apiVersion, _ := raw["api_version"].(string)

	return &WebhookEvent{
		WebhookID:  webhookID,
		EventID:    eventID,
		EventType:  eventType,
		OccurredAt: occurredAt,
		TenantID:   tenantID,
		APIVersion: apiVersion,
		Payload:    payload,
		KeyID:      keyID,
	}, nil
}
