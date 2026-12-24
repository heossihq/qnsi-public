import pytest

from qnsi.crypto import _registry as registry


def test_registry_prefers_liboqs_016_names() -> None:
    assert registry.SIGNATURE_ALGORITHMS["SLH-DSA-SHAKE-128f"][0] == "SLH_DSA_PURE_SHAKE_128F"


@pytest.mark.parametrize(
    "name",
    [
        "CROSS-RSDP-128-balanced",
        "CROSS-RSDP-256-balanced",
        "cross-rsdp-128-balanced",
        "cross-rsdpg-256-small",
    ],
)
def test_cross_signatures_removed_fail_closed(name: str) -> None:
    """CROSS was removed outright (2026-11-05); its names must fail closed."""
    assert name not in registry.SIGNATURE_ALGORITHMS
    assert registry.is_supported_signature(name) is False
    with pytest.raises(ValueError):
        registry.resolve_signature_candidates(name)


@pytest.mark.parametrize("name", ["HQC-128", "HQC-192", "HQC-256", "hqc-128", "HQC-1"])
def test_hqc_not_registered_fail_closed(name: str) -> None:
    """QNSI never offers HQC (founder decision 2026-07-08); its names must fail closed."""
    assert name not in registry.KEM_ALGORITHMS
    assert registry.is_supported_kem(name) is False
    with pytest.raises(ValueError):
        registry.resolve_kem_candidates(name)
def test_ml_dsa_never_falls_back_to_round3_dilithium() -> None:
    """Round-3 Dilithium is not FIPS 204 ML-DSA; it must never run under an ML-DSA name."""
    ml_dsa_entries = {
        name: candidates
        for name, candidates in registry.SIGNATURE_ALGORITHMS.items()
        if name.startswith("ML-DSA-")
    }
    assert sorted(ml_dsa_entries) == ["ML-DSA-44", "ML-DSA-65", "ML-DSA-87"]
    for name, candidates in ml_dsa_entries.items():
        assert not any("dilithium" in candidate.lower() for candidate in candidates), name
        assert registry.resolve_signature_candidates(name) == (name,)
