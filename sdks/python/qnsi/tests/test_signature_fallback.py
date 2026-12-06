"""Candidate fallback in the signature wrapper, exercised against the real liboqs binding.

A registered algorithm maps to an ordered tuple of liboqs mechanism names, because liboqs has
renamed schemes across releases. The wrapper tries each name in order and uses the first one the
installed build accepts; when the build accepts none, construction fails closed.

Every algorithm in the shipped registry is exposed by the pinned liboqs build, so these paths are
reached by registering, for the duration of one test, a mechanism name that liboqs itself rejects.
The rejection comes from liboqs, not from a stand-in.
"""
import oqs
import pytest

from qnsi.crypto import MlDsa, _registry

UNEXPOSED = "QNSI-Test-Unexposed-Signature"


def test_the_probe_name_is_rejected_by_liboqs():
    assert UNEXPOSED not in oqs.get_enabled_sig_mechanisms()
    with pytest.raises(Exception, match=UNEXPOSED):
        oqs.Signature(UNEXPOSED)


def test_falls_back_to_the_next_candidate_the_build_exposes(monkeypatch):
    monkeypatch.setitem(
        _registry.SIGNATURE_ALGORITHMS, "QNSI-Test-Fallback", (UNEXPOSED, "ML-DSA-65")
    )
    with MlDsa("QNSI-Test-Fallback") as sig:
        assert sig.algorithm == "QNSI-Test-Fallback"
        assert sig.liboqs_name == "ML-DSA-65"
        pair = sig.keygen()
        signature = sig.sign(b"fallback", pair.secret_key)
        assert sig.verify(b"fallback", signature, pair.public_key)


def test_fails_closed_when_the_build_exposes_no_candidate(monkeypatch):
    monkeypatch.setitem(_registry.SIGNATURE_ALGORITHMS, "QNSI-Test-Absent", (UNEXPOSED,))
    expected = "does not expose signature 'QNSI-Test-Absent'"
    with pytest.raises(RuntimeError, match=expected) as raised:
        MlDsa("QNSI-Test-Absent")
    assert UNEXPOSED in str(raised.value)
    assert "Last error:" in str(raised.value)
