package crypto

import (
	"strings"
	"testing"
)

func TestRegistryPrefersLiboqs016Names(t *testing.T) {
	if got := sigCandidates["SLH-DSA-SHAKE-128f"][0]; got != "SLH_DSA_PURE_SHAKE_128F" {
		t.Fatalf("SLH-DSA-SHAKE-128f first candidate = %q, want SLH_DSA_PURE_SHAKE_128F", got)
	}
}

// TestCrossSignaturesRemovedFailClosed asserts the CROSS family (removed
// outright 2026-11-05) is no longer registered and is not advertised by
// SupportedSignatures.
func TestCrossSignaturesRemovedFailClosed(t *testing.T) {
	crossNames := []string{
		"cross-rsdp-128-balanced", "cross-rsdp-128-fast", "cross-rsdp-128-small",
		"cross-rsdp-192-balanced", "cross-rsdp-192-fast", "cross-rsdp-192-small",
		"cross-rsdp-256-balanced", "cross-rsdp-256-fast", "cross-rsdp-256-small",
		"cross-rsdpg-128-balanced", "cross-rsdpg-128-fast", "cross-rsdpg-128-small",
		"cross-rsdpg-192-balanced", "cross-rsdpg-192-fast", "cross-rsdpg-192-small",
		"cross-rsdpg-256-balanced", "cross-rsdpg-256-fast", "cross-rsdpg-256-small",
	}
	for _, name := range crossNames {
		if _, ok := sigCandidates[name]; ok {
			t.Fatalf("CROSS signature %q is still registered; it must be removed", name)
		}
	}
	for _, name := range SupportedSignatures() {
		if len(name) >= 5 && name[:5] == "cross" {
			t.Fatalf("SupportedSignatures() still advertises CROSS name %q", name)
		}
	}
}

// TestHqcNotRegistered asserts HQC is never registered or advertised: QNSI
// never offers it (founder decision 2026-07-08).
func TestHqcNotRegistered(t *testing.T) {
	for _, name := range []string{"HQC-128", "HQC-192", "HQC-256", "HQC-1", "HQC-3", "HQC-5"} {
		if _, ok := kemCandidates[name]; ok {
			t.Fatalf("HQC KEM %q is registered; it must not be offered", name)
		}
	}
	for _, name := range SupportedKEMs() {
		if len(name) >= 3 && (name[:3] == "HQC" || name[:3] == "hqc") {
			t.Fatalf("SupportedKEMs() advertises HQC name %q", name)
		}
	}
}

// Classic McEliece was retired with the liboqs 0.17.0 upgrade (founder decision
// 2026-12-11): liboqs 0.17.0 builds it OFF by default and removes it in 0.18.0.
func TestClassicMcElieceNotRegistered(t *testing.T) {
	for _, name := range SupportedKEMs() {
		if strings.Contains(strings.ToLower(name), "mceliece") {
			t.Fatalf("SupportedKEMs() advertises Classic McEliece name %q", name)
		}
	}
	if _, err := NewKem("Classic-McEliece-348864"); err == nil {
		t.Fatal("accepted retired Classic McEliece KEM")
	}
}
