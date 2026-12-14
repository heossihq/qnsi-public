package crypto

import (
	"errors"
	"strings"
	"testing"

	"github.com/open-quantum-safe/liboqs-go/oqs"
)

// These tests replace one native liboqs entry point at a time with a function
// that returns an error, while every other operation still executes the real
// liboqs 0.17.0 primitive. They prove that a native failure is surfaced as an
// error and never produces key material, a signature or a shared secret.

var errInjectedNative = errors.New("injected native failure")

func failKEMInit(t *testing.T) {
	t.Helper()
	original := initKEM
	initKEM = func(*oqs.KeyEncapsulation, string, []byte) error { return errInjectedNative }
	t.Cleanup(func() { initKEM = original })
}

func failSigInit(t *testing.T) {
	t.Helper()
	original := initSig
	initSig = func(*oqs.Signature, string, []byte) error { return errInjectedNative }
	t.Cleanup(func() { initSig = original })
}

func TestNativeKEMInitFailureIsReturned(t *testing.T) {
	failKEMInit(t)
	kem, err := NewKem("ML-KEM-768")
	if kem != nil || !errors.Is(err, errInjectedNative) || !strings.Contains(err.Error(), `liboqs init failed for "ML-KEM-768"`) {
		t.Fatalf("NewKem returned %v, %v", kem, err)
	}
}

func TestNativeSigInitFailureIsReturned(t *testing.T) {
	failSigInit(t)
	sig, err := NewSig("ML-DSA-65")
	if sig != nil || !errors.Is(err, errInjectedNative) || !strings.Contains(err.Error(), `liboqs init failed for "ML-DSA-65"`) {
		t.Fatalf("NewSig returned %v, %v", sig, err)
	}
}

func TestNativeKEMKeygenFailureReturnsNoKeys(t *testing.T) {
	kem, err := NewKem("ML-KEM-768")
	if err != nil {
		t.Fatal(err)
	}
	defer kem.Close()
	original := generateKEMKeyPair
	generateKEMKeyPair = func(*oqs.KeyEncapsulation) ([]byte, error) { return nil, errInjectedNative }
	t.Cleanup(func() { generateKEMKeyPair = original })
	keys, err := kem.Keygen()
	if !errors.Is(err, errInjectedNative) || !strings.HasPrefix(err.Error(), "qnsi/crypto: keygen:") {
		t.Fatalf("Keygen error = %v", err)
	}
	if keys.PublicKey != nil || keys.SecretKey != nil {
		t.Fatal("failed keygen returned key material")
	}
}

func TestNativeSigKeygenFailureReturnsNoKeys(t *testing.T) {
	sig, err := NewSig("ML-DSA-65")
	if err != nil {
		t.Fatal(err)
	}
	defer sig.Close()
	original := generateSigKeyPair
	generateSigKeyPair = func(*oqs.Signature) ([]byte, error) { return nil, errInjectedNative }
	t.Cleanup(func() { generateSigKeyPair = original })
	keys, err := sig.Keygen()
	if !errors.Is(err, errInjectedNative) || !strings.HasPrefix(err.Error(), "qnsi/crypto: keygen:") {
		t.Fatalf("Keygen error = %v", err)
	}
	if keys.PublicKey != nil || keys.SecretKey != nil {
		t.Fatal("failed keygen returned key material")
	}
}

func TestNativeDecapsulationRebindFailureReturnsNoSecret(t *testing.T) {
	kem, err := NewKem("ML-KEM-768")
	if err != nil {
		t.Fatal(err)
	}
	defer kem.Close()
	keys, err := kem.Keygen()
	if err != nil {
		t.Fatal(err)
	}
	encapsulation, err := kem.Encapsulate(keys.PublicKey)
	if err != nil {
		t.Fatal(err)
	}
	failKEMInit(t)
	secret, err := kem.Decapsulate(encapsulation.Ciphertext, keys.SecretKey)
	if secret != nil || !errors.Is(err, errInjectedNative) || !strings.HasPrefix(err.Error(), "qnsi/crypto: rebind kem for decap:") {
		t.Fatalf("Decapsulate returned %x, %v", secret, err)
	}
}

func TestNativeSigningRebindFailureReturnsNoSignature(t *testing.T) {
	sig, err := NewSig("ML-DSA-65")
	if err != nil {
		t.Fatal(err)
	}
	defer sig.Close()
	keys, err := sig.Keygen()
	if err != nil {
		t.Fatal(err)
	}
	failSigInit(t)
	signature, err := sig.Sign([]byte("message"), keys.SecretKey)
	if signature != nil || !errors.Is(err, errInjectedNative) || !strings.HasPrefix(err.Error(), "qnsi/crypto: rebind sig for sign:") {
		t.Fatalf("Sign returned %x, %v", signature, err)
	}
}

// A registry entry whose every candidate is absent from the linked liboqs
// build must fail closed. Classic McEliece is built OFF by default in the
// pinned liboqs 0.17.0, and the signature name is unknown to liboqs; both are
// asserted against the real library before the registry entry is exercised.
func TestRegistryEntryWithoutEnabledCandidateFailsClosed(t *testing.T) {
	const kemName, kemCandidate = "QNSI-TEST-UNAVAILABLE-KEM", "Classic-McEliece-348864"
	const sigName, sigCandidate = "QNSI-TEST-UNAVAILABLE-SIG", "QNSI-Unknown-Signature"
	if oqs.IsKEMEnabled(kemCandidate) || oqs.IsSigEnabled(sigCandidate) {
		t.Fatal("candidate unexpectedly enabled in the linked liboqs build")
	}
	kemCandidates[kemName] = []string{kemCandidate}
	sigCandidates[sigName] = []string{sigCandidate}
	t.Cleanup(func() {
		delete(kemCandidates, kemName)
		delete(sigCandidates, sigName)
	})
	kem, err := NewKem(kemName)
	if kem != nil || err == nil || !strings.Contains(err.Error(), "not enabled in this liboqs build") {
		t.Fatalf("NewKem returned %v, %v", kem, err)
	}
	sig, err := NewSig(sigName)
	if sig != nil || err == nil || !strings.Contains(err.Error(), "not enabled in this liboqs build") {
		t.Fatalf("NewSig returned %v, %v", sig, err)
	}
}
