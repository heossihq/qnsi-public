package crypto

import "testing"

func TestRegistryPrefersLiboqs016Names(t *testing.T) {
	if got := kemCandidates["HQC-128"][0]; got != "HQC-1" {
		t.Fatalf("HQC-128 first candidate = %q, want HQC-1", got)
	}
	if got := kemCandidates["HQC-192"][0]; got != "HQC-3" {
		t.Fatalf("HQC-192 first candidate = %q, want HQC-3", got)
	}
	if got := kemCandidates["HQC-256"][0]; got != "HQC-5" {
		t.Fatalf("HQC-256 first candidate = %q, want HQC-5", got)
	}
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
