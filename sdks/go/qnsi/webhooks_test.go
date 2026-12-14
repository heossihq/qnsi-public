package qnsi

import (
	"bytes"
	"crypto/mldsa"
	"crypto/sha3"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

const prodFingerprint = "13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5"

type webhookVector struct {
	KeyID             string `json:"keyId"`
	Algorithm         string `json:"algorithm"`
	PublicKey         string `json:"publicKey"`
	PublicKeySHA3_256 string `json:"publicKeySha3_256"`
	WebhookID         string `json:"webhookId"`
	Timestamp         string `json:"timestamp"`
	EventType         string `json:"eventType"`
	SignatureHeader   string `json:"signatureHeader"`
	BodyBase64        string `json:"bodyBase64"`
}

type loadedVector struct {
	v      webhookVector
	pub    []byte
	body   []byte
	now    time.Time
	header http.Header
}

func loadVector(t *testing.T) loadedVector {
	t.Helper()
	raw, err := os.ReadFile("testdata/webhook-test-vector.json")
	if err != nil {
		t.Fatalf("read vector: %v", err)
	}
	var v webhookVector
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatalf("decode vector: %v", err)
	}
	pub, err := base64.StdEncoding.DecodeString(v.PublicKey)
	if err != nil {
		t.Fatalf("decode public key: %v", err)
	}
	body, err := base64.StdEncoding.DecodeString(v.BodyBase64)
	if err != nil {
		t.Fatalf("decode body: %v", err)
	}
	now, err := time.Parse(time.RFC3339Nano, v.Timestamp)
	if err != nil {
		t.Fatalf("parse timestamp: %v", err)
	}
	h := http.Header{}
	h.Set(HeaderWebhookID, v.WebhookID)
	h.Set(HeaderWebhookTimestamp, v.Timestamp)
	h.Set(HeaderWebhookEventType, v.EventType)
	h.Set(HeaderSignatureKeyID, v.KeyID)
	h.Set(HeaderSignature, v.SignatureHeader)
	return loadedVector{v: v, pub: pub, body: body, now: now, header: h}
}

func (lv loadedVector) opts() *WebhookVerifyOptions {
	return &WebhookVerifyOptions{TrustedKeys: map[string][]byte{lv.v.KeyID: lv.pub}, Now: lv.now}
}

func expectWebhookError(t *testing.T, err error, want string) {
	t.Helper()
	var we *WebhookError
	if !errors.As(err, &we) {
		t.Fatalf("expected *WebhookError containing %q, got %v", want, err)
	}
	if !strings.Contains(we.Reason, want) {
		t.Fatalf("expected reason containing %q, got %q", want, we.Reason)
	}
}

func sha3Hex(b []byte) string {
	sum := sha3.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// testSigner derives the fixture's fixed-seed TEST key with Go's own ML-DSA
// implementation so tests can sign bodies the vector does not cover.
func testSigner(t *testing.T) *mldsa.PrivateKey {
	t.Helper()
	seed := sha3.Sum256([]byte("qnsi-webhook-sdk-test-vector-v1"))
	sk, err := mldsa.NewPrivateKey(mldsa.MLDSA65(), seed[:])
	if err != nil {
		t.Fatalf("derive test key: %v", err)
	}
	return sk
}

func signedHeader(t *testing.T, sk *mldsa.PrivateKey, keyID, id, ts string, body []byte) http.Header {
	t.Helper()
	msg := append([]byte(WebhookSignatureVersion+"\n"+id+"\n"+ts+"\n"), body...)
	sig, err := sk.Sign(nil, msg, &mldsa.Options{})
	if err != nil {
		t.Fatalf("sign: %v", err)
	}
	h := http.Header{}
	h.Set(HeaderWebhookID, id)
	h.Set(HeaderWebhookTimestamp, ts)
	h.Set(HeaderSignatureKeyID, keyID)
	h.Set(HeaderSignature, signaturePrefix+base64.StdEncoding.EncodeToString(sig))
	return h
}

func TestVerifyWebhook_ValidVector(t *testing.T) {
	lv := loadVector(t)
	if lv.v.Algorithm != WebhookSignatureAlgorithm {
		t.Fatalf("vector algorithm %q", lv.v.Algorithm)
	}
	if got := sha3Hex(lv.pub); got != lv.v.PublicKeySHA3_256 {
		t.Fatalf("vector key SHA3-256 %s, want %s", got, lv.v.PublicKeySHA3_256)
	}
	ev, err := VerifyWebhook(lv.body, lv.header, lv.opts())
	if err != nil {
		t.Fatalf("valid vector failed: %v", err)
	}
	if ev.WebhookID != lv.v.WebhookID || ev.EventType != lv.v.EventType || ev.KeyID != lv.v.KeyID {
		t.Fatalf("unexpected event: %+v", ev)
	}
	var body map[string]any
	if err := json.Unmarshal(lv.body, &body); err != nil {
		t.Fatalf("decode body: %v", err)
	}
	if ev.EventID != body["event_id"] || ev.TenantID != body["tenant_id"] ||
		ev.OccurredAt != body["occurred_at"] || ev.APIVersion != body["api_version"] {
		t.Fatalf("event fields do not match body: %+v", ev)
	}
	if ev.APIVersion != "2026-12-13" || ev.Payload == nil {
		t.Fatalf("unexpected api version or payload: %+v", ev)
	}
}

// The Go standard library derives the same public key from the documented
// fixture seed, which shows the vector and crypto/mldsa agree on FIPS 204.
func TestVerifyWebhook_StdlibDerivesVectorKey(t *testing.T) {
	lv := loadVector(t)
	if !bytes.Equal(testSigner(t).PublicKey().Bytes(), lv.pub) {
		t.Fatalf("crypto/mldsa key from the documented seed differs from the vector key")
	}
}

func TestVerifyWebhook_HeadersCaseInsensitive(t *testing.T) {
	lv := loadVector(t)
	h := http.Header{}
	for k, vs := range lv.header {
		h.Set(strings.ToLower(k), vs[0])
	}
	if _, err := VerifyWebhook(lv.body, h, lv.opts()); err != nil {
		t.Fatalf("lower-case header names failed: %v", err)
	}
}

func TestVerifyWebhook_FlippedBodyByte(t *testing.T) {
	lv := loadVector(t)
	body := bytes.Clone(lv.body)
	body[len(body)/2] ^= 0x01
	_, err := VerifyWebhook(body, lv.header, lv.opts())
	expectWebhookError(t, err, "signature mismatch")
}

func TestVerifyWebhook_FlippedSignatureByte(t *testing.T) {
	lv := loadVector(t)
	sig, _ := base64.StdEncoding.DecodeString(strings.TrimPrefix(lv.v.SignatureHeader, signaturePrefix))
	sig[100] ^= 0x01
	lv.header.Set(HeaderSignature, signaturePrefix+base64.StdEncoding.EncodeToString(sig))
	_, err := VerifyWebhook(lv.body, lv.header, lv.opts())
	expectWebhookError(t, err, "signature mismatch")
}

func TestVerifyWebhook_WrongKeyID(t *testing.T) {
	lv := loadVector(t)
	lv.header.Set(HeaderSignatureKeyID, "qnsi-webhook-other")
	_, err := VerifyWebhook(lv.body, lv.header, lv.opts())
	expectWebhookError(t, err, "unknown signing key id")
}

func TestVerifyWebhook_EmptyTrustedMapTrustsNothing(t *testing.T) {
	lv := loadVector(t)
	_, err := VerifyWebhook(lv.body, lv.header, &WebhookVerifyOptions{TrustedKeys: map[string][]byte{}, Now: lv.now})
	expectWebhookError(t, err, "unknown signing key id")
}

func TestVerifyWebhook_CallerMapIsNotMergedWithDefault(t *testing.T) {
	lv := loadVector(t)
	lv.header.Set(HeaderSignatureKeyID, DefaultWebhookKeyID)
	_, err := VerifyWebhook(lv.body, lv.header, lv.opts())
	expectWebhookError(t, err, "unknown signing key id")
}

func TestVerifyWebhook_SignatureWithoutPrefix(t *testing.T) {
	lv := loadVector(t)
	lv.header.Set(HeaderSignature, strings.TrimPrefix(lv.v.SignatureHeader, signaturePrefix))
	_, err := VerifyWebhook(lv.body, lv.header, lv.opts())
	expectWebhookError(t, err, "must start with 'ML-DSA-65='")
}

func TestVerifyWebhook_SignatureNotBase64(t *testing.T) {
	lv := loadVector(t)
	lv.header.Set(HeaderSignature, signaturePrefix+"not base64!")
	_, err := VerifyWebhook(lv.body, lv.header, lv.opts())
	expectWebhookError(t, err, "not valid base64")
}

func TestVerifyWebhook_WrongLengthSignature(t *testing.T) {
	lv := loadVector(t)
	sig, _ := base64.StdEncoding.DecodeString(strings.TrimPrefix(lv.v.SignatureHeader, signaturePrefix))
	lv.header.Set(HeaderSignature, signaturePrefix+base64.StdEncoding.EncodeToString(sig[:len(sig)-1]))
	_, err := VerifyWebhook(lv.body, lv.header, lv.opts())
	expectWebhookError(t, err, "must be 3309 bytes")
}

func TestVerifyWebhook_MissingRequiredHeaders(t *testing.T) {
	for _, name := range []string{HeaderWebhookID, HeaderWebhookTimestamp, HeaderSignature, HeaderSignatureKeyID} {
		t.Run(name, func(t *testing.T) {
			lv := loadVector(t)
			lv.header.Del(name)
			_, err := VerifyWebhook(lv.body, lv.header, lv.opts())
			expectWebhookError(t, err, "missing "+name)
		})
	}
}

func TestVerifyWebhook_Skew(t *testing.T) {
	lv := loadVector(t)
	cases := []struct {
		name string
		now  time.Time
		want string
	}{
		{"too old", lv.now.Add(MaxWebhookSkew + time.Second), "too old"},
		{"in the future", lv.now.Add(-MaxWebhookSkew - time.Second), "in the future"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			o := lv.opts()
			o.Now = c.now
			_, err := VerifyWebhook(lv.body, lv.header, o)
			expectWebhookError(t, err, c.want)
		})
	}
	o := lv.opts()
	o.Now = lv.now.Add(MaxWebhookSkew)
	if _, err := VerifyWebhook(lv.body, lv.header, o); err != nil {
		t.Fatalf("skew exactly at the limit must pass: %v", err)
	}
	o.MaxSkew = time.Minute
	_, err := VerifyWebhook(lv.body, lv.header, o)
	expectWebhookError(t, err, "too old")
}

func TestVerifyWebhook_NegativeMaxSkew(t *testing.T) {
	lv := loadVector(t)
	o := lv.opts()
	o.MaxSkew = -time.Second
	_, err := VerifyWebhook(lv.body, lv.header, o)
	expectWebhookError(t, err, "must not be negative")
}

func TestVerifyWebhook_BadTimestamp(t *testing.T) {
	lv := loadVector(t)
	lv.header.Set(HeaderWebhookTimestamp, "13/12/2026 09:30")
	_, err := VerifyWebhook(lv.body, lv.header, lv.opts())
	expectWebhookError(t, err, "not RFC 3339")
}

func TestVerifyWebhook_DefaultNowRejectsVectorTimestamp(t *testing.T) {
	lv := loadVector(t)
	_, err := VerifyWebhook(lv.body, lv.header, &WebhookVerifyOptions{TrustedKeys: map[string][]byte{lv.v.KeyID: lv.pub}})
	if lv.now.Before(time.Now().Add(-MaxWebhookSkew)) {
		expectWebhookError(t, err, "too old")
	} else if err != nil {
		t.Fatalf("vector within the skew window of the real clock failed: %v", err)
	}
}

func TestVerifyWebhook_EventTypeHeaderMismatch(t *testing.T) {
	lv := loadVector(t)
	lv.header.Set(HeaderWebhookEventType, "security.other.v1")
	_, err := VerifyWebhook(lv.body, lv.header, lv.opts())
	expectWebhookError(t, err, "does not match")
}

func TestVerifyWebhook_EventTypeHeaderOptional(t *testing.T) {
	lv := loadVector(t)
	lv.header.Del(HeaderWebhookEventType)
	if _, err := VerifyWebhook(lv.body, lv.header, lv.opts()); err != nil {
		t.Fatalf("absent event-type header must pass: %v", err)
	}
}

func TestVerifyWebhook_InvalidTrustedKey(t *testing.T) {
	lv := loadVector(t)
	_, err := VerifyWebhook(lv.body, lv.header, &WebhookVerifyOptions{
		TrustedKeys: map[string][]byte{lv.v.KeyID: lv.pub[:100]},
		Now:         lv.now,
	})
	expectWebhookError(t, err, "not a valid ML-DSA-65 public key")
}

func TestVerifyWebhook_SignedBodyShapeChecks(t *testing.T) {
	sk := testSigner(t)
	pub := sk.PublicKey().Bytes()
	const keyID = "qnsi-webhook-test-vector"
	ts := "2026-12-13T09:30:00.000Z"
	now, _ := time.Parse(time.RFC3339Nano, ts)
	opts := &WebhookVerifyOptions{TrustedKeys: map[string][]byte{keyID: pub}, Now: now}
	cases := []struct {
		name string
		body string
		want string
	}{
		{"array", `[1,2]`, "not a JSON object"},
		{"null", `null`, "not a JSON object"},
		{"string", `"x"`, "not a JSON object"},
		{"invalid json", `{`, "not a JSON object"},
		{"missing event_type", `{"event_id":"e1"}`, "missing event_type"},
		{"non-string event_type", `{"event_type":1,"event_id":"e1"}`, "missing event_type"},
		{"missing event_id", `{"event_type":"t"}`, "missing event_id"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			body := []byte(c.body)
			_, err := VerifyWebhook(body, signedHeader(t, sk, keyID, "wh-1", ts, body), opts)
			expectWebhookError(t, err, c.want)
		})
	}

	body := []byte(`{"event_type":"t","event_id":"e1"}`)
	ev, err := VerifyWebhook(body, signedHeader(t, sk, keyID, "wh-2", ts, body), opts)
	if err != nil {
		t.Fatalf("minimal signed body failed: %v", err)
	}
	if ev.Payload == nil || len(ev.Payload) != 0 || ev.TenantID != "" || ev.WebhookID != "wh-2" {
		t.Fatalf("absent payload must be {}: %+v", ev)
	}
}

func TestDefaultWebhookKeys_PinnedProductionKey(t *testing.T) {
	keys := DefaultWebhookKeys()
	if len(keys) != 1 {
		t.Fatalf("default key set has %d entries, want 1", len(keys))
	}
	pub, ok := keys[DefaultWebhookKeyID]
	if !ok || DefaultWebhookKeyID != "qnsi-webhook-2026-12" {
		t.Fatalf("default key set must contain exactly qnsi-webhook-2026-12: %v", keys)
	}
	if len(pub) != 1952 {
		t.Fatalf("production key is %d bytes, want 1952", len(pub))
	}
	if got := sha3Hex(pub); got != prodFingerprint {
		t.Fatalf("production key SHA3-256 %s, want %s", got, prodFingerprint)
	}
	if _, err := mldsa.NewPublicKey(mldsa.MLDSA65(), pub); err != nil {
		t.Fatalf("production key is not a valid ML-DSA-65 public key: %v", err)
	}
	pub[0] ^= 0xff
	if got := sha3Hex(DefaultWebhookKeys()[DefaultWebhookKeyID]); got != prodFingerprint {
		t.Fatalf("mutating a returned key changed the embedded key")
	}
}

func TestVerifyWebhook_ProductionKeyDoesNotVerifyVector(t *testing.T) {
	lv := loadVector(t)
	lv.header.Set(HeaderSignatureKeyID, DefaultWebhookKeyID)
	_, err := VerifyWebhook(lv.body, lv.header, &WebhookVerifyOptions{Now: lv.now})
	expectWebhookError(t, err, "signature mismatch")
	_, err = VerifyWebhook(lv.body, lv.header, nil)
	if err == nil {
		t.Fatalf("nil options with the production key must not verify the test vector")
	}
}

func TestVerifyWebhook_NilOptionsUsesDefaults(t *testing.T) {
	lv := loadVector(t)
	_, err := VerifyWebhook(lv.body, lv.header, nil)
	expectWebhookError(t, err, "unknown signing key id")
}

func TestWebhookError_Message(t *testing.T) {
	err := webhookError("signature mismatch")
	if err.Error() != "qnsi: webhook error: signature mismatch" {
		t.Fatalf("unexpected message %q", err.Error())
	}
}
