import pytest

from qnsi.crypto import _registry as registry


def test_registry_prefers_liboqs_016_names() -> None:
    assert registry.KEM_ALGORITHMS["HQC-128"][0] == "HQC-1"
    assert registry.KEM_ALGORITHMS["HQC-192"][0] == "HQC-3"
    assert registry.KEM_ALGORITHMS["HQC-256"][0] == "HQC-5"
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
