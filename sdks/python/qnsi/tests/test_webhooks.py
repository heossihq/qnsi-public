"""ML-DSA-65 webhook verification, exercised against the real liboqs binding.

The fixture is the cross-SDK test vector: a fixed-seed ML-DSA-65 TEST key, not the
production signing key. Cases that need a validly signed body the vector does not carry
(non-object JSON, missing fields) are signed here with liboqs itself.
"""

from __future__ import annotations

import base64
import hashlib
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import oqs
import pytest

import qnsi
from qnsi import (
    DEFAULT_WEBHOOK_KEYS,
    QnsiWebhookError,
    QnsiWebhookEvent,
    parse_qnsi_webhook,
    verify_qnsi_webhook_signature,
    webhook_signing_message,
)
from qnsi.crypto import MlDsa, _registry
from qnsi.webhooks import WEBHOOK_HEADERS, _parse_iso8601_utc

VECTOR = json.loads(
    (Path(__file__).parent / "fixtures" / "webhook-test-vector.json").read_text(encoding="utf-8")
)
BODY = base64.b64decode(VECTOR["bodyBase64"])
VECTOR_KEY = base64.b64decode(VECTOR["publicKey"])
VECTOR_KEYS = {VECTOR["keyId"]: VECTOR_KEY}
NOW = _parse_iso8601_utc(VECTOR["timestamp"])
PRODUCTION_KEY_ID = "qnsi-webhook-2026-12"
PRODUCTION_FINGERPRINT = "13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5"


def _headers(**overrides: str | None) -> dict[str, str]:
    base = {
        "X-QNSI-Webhook-Id": VECTOR["webhookId"],
        "X-QNSI-Webhook-Timestamp": VECTOR["timestamp"],
        "X-QNSI-Event-Type": VECTOR["eventType"],
        "X-QNSI-Signature-Key-Id": VECTOR["keyId"],
        "X-QNSI-Signature": VECTOR["signatureHeader"],
    }
    for name, value in overrides.items():
        header = name.replace("_", "-")
        if value is None:
            base.pop(header)
        else:
            base[header] = value
    return base


def _parse(body: bytes = BODY, headers=None, **kwargs):
    kwargs.setdefault("trusted_keys", VECTOR_KEYS)
    kwargs.setdefault("now", NOW)
    return parse_qnsi_webhook(
        body=body, headers=_headers() if headers is None else headers, **kwargs
    )


@pytest.fixture(scope="module")
def signer():
    """A fresh liboqs ML-DSA-65 key that signs bodies the vector does not carry."""
    with MlDsa("ML-DSA-65") as sig:
        pair = sig.keygen()

        def sign(body: bytes, *, webhook_id="wh-local", timestamp=VECTOR["timestamp"]):
            message = webhook_signing_message(webhook_id, timestamp, body)
            signature = sig.sign(message, pair.secret_key)
            return {
                "x-qnsi-webhook-id": webhook_id,
                "x-qnsi-webhook-timestamp": timestamp,
                "x-qnsi-signature-key-id": "local-test",
                "x-qnsi-signature": "ML-DSA-65=" + base64.b64encode(signature).decode(),
            }

        yield sign, {"local-test": pair.public_key}


def _flip(data: bytes, index: int) -> bytes:
    flipped = bytearray(data)
    flipped[index] ^= 0x01
    return bytes(flipped)


# ---- the valid vector -------------------------------------------------------------


def test_fixture_is_the_documented_test_key():
    assert VECTOR["algorithm"] == "ML-DSA-65"
    assert len(VECTOR_KEY) == 1952
    assert hashlib.sha3_256(VECTOR_KEY).hexdigest() == VECTOR["publicKeySha3_256"]
    assert VECTOR["keyId"] != PRODUCTION_KEY_ID


def test_valid_vector_verifies_and_parses():
    event = _parse()
    assert isinstance(event, QnsiWebhookEvent)
    body = json.loads(BODY)
    assert event.webhook_id == VECTOR["webhookId"]
    assert event.event_type == VECTOR["eventType"] == body["event_type"]
    assert event.event_id == body["event_id"]
    assert event.occurred_at == body["occurred_at"]
    assert event.tenant_id == body["tenant_id"]
    assert event.api_version == body["api_version"] == "2026-12-13"
    assert event.payload == body["payload"]
    assert event.key_id == VECTOR["keyId"]


def test_verify_returns_the_verifying_key_id():
    key_id = verify_qnsi_webhook_signature(
        body=BODY, headers=_headers(), trusted_keys=VECTOR_KEYS, now=NOW
    )
    assert key_id == VECTOR["keyId"]


def test_independent_liboqs_verify_agrees_with_the_sdk():
    """liboqs called directly, not through the SDK, accepts the same message."""
    message = webhook_signing_message(VECTOR["webhookId"], VECTOR["timestamp"], BODY)
    assert message.startswith(b"qnsi-webhook-v1\n" + VECTOR["webhookId"].encode() + b"\n")
    signature = base64.b64decode(VECTOR["signatureHeader"].removeprefix("ML-DSA-65="))
    with oqs.Signature("ML-DSA-65") as independent:
        assert independent.verify(message, signature, VECTOR_KEY) is True
        assert independent.verify(_flip(message, len(message) - 1), signature, VECTOR_KEY) is False


def test_header_names_are_case_insensitive_and_pairs_are_accepted():
    lowered = {name.lower(): value for name, value in _headers().items()}
    assert _parse(headers=lowered).event_id
    upper = [(name.upper(), value) for name, value in _headers().items()]
    assert _parse(headers=upper).event_id


def test_event_type_header_is_optional():
    assert _parse(headers=_headers(X_QNSI_Event_Type=None)).event_type == VECTOR["eventType"]


def test_bytearray_body_is_accepted():
    assert _parse(body=bytearray(BODY)).event_id


def test_skew_within_window_passes_both_directions():
    assert _parse(now=NOW + timedelta(seconds=299)).event_id
    assert _parse(now=NOW - timedelta(seconds=299)).event_id
    assert _parse(now=NOW + timedelta(minutes=10), max_skew_seconds=601).event_id


# ---- tampering ---------------------------------------------------------------------


@pytest.mark.parametrize("index", [0, len(BODY) // 2, len(BODY) - 1])
def test_flipped_body_byte_fails(index):
    with pytest.raises(QnsiWebhookError, match="signature mismatch"):
        _parse(body=_flip(BODY, index))


@pytest.mark.parametrize("index", [0, 1654, 3308])
def test_flipped_signature_byte_fails(index):
    signature = base64.b64decode(VECTOR["signatureHeader"].removeprefix("ML-DSA-65="))
    header = "ML-DSA-65=" + base64.b64encode(_flip(signature, index)).decode()
    with pytest.raises(QnsiWebhookError, match="signature mismatch"):
        _parse(headers=_headers(X_QNSI_Signature=header))


def test_changed_webhook_id_or_timestamp_fails():
    with pytest.raises(QnsiWebhookError, match="signature mismatch"):
        _parse(headers=_headers(X_QNSI_Webhook_Id="6f1d3c1e-6b0e-4a59-9a39-1f2a9f0d6b7f"))
    with pytest.raises(QnsiWebhookError, match="signature mismatch"):
        _parse(headers=_headers(X_QNSI_Webhook_Timestamp="2026-12-13T09:30:00.001Z"))


def test_wrong_key_id_fails():
    with pytest.raises(QnsiWebhookError, match="unknown signing key id"):
        _parse(headers=_headers(X_QNSI_Signature_Key_Id="qnsi-webhook-other"))


def test_vector_key_id_is_unknown_to_the_default_key_set():
    with pytest.raises(QnsiWebhookError, match="unknown signing key id"):
        parse_qnsi_webhook(body=BODY, headers=_headers(), now=NOW)


def test_production_key_does_not_verify_the_test_vector():
    production = {VECTOR["keyId"]: DEFAULT_WEBHOOK_KEYS[PRODUCTION_KEY_ID]}
    with pytest.raises(QnsiWebhookError, match="signature mismatch"):
        _parse(trusted_keys=production)
    with pytest.raises(QnsiWebhookError, match="signature mismatch"):
        parse_qnsi_webhook(
            body=BODY, headers=_headers(X_QNSI_Signature_Key_Id=PRODUCTION_KEY_ID), now=NOW
        )


def test_caller_key_map_replaces_the_default_set():
    with pytest.raises(QnsiWebhookError, match="unknown signing key id"):
        parse_qnsi_webhook(
            body=BODY,
            headers=_headers(X_QNSI_Signature_Key_Id=PRODUCTION_KEY_ID),
            trusted_keys=VECTOR_KEYS,
            now=NOW,
        )
    with pytest.raises(QnsiWebhookError, match="unknown signing key id"):
        _parse(trusted_keys={})


@pytest.mark.parametrize(
    "header",
    [
        VECTOR["signatureHeader"].removeprefix("ML-DSA-65="),
        "sha256=" + VECTOR["signatureHeader"].removeprefix("ML-DSA-65="),
        "ml-dsa-65=" + VECTOR["signatureHeader"].removeprefix("ML-DSA-65="),
    ],
)
def test_header_without_prefix_fails(header):
    with pytest.raises(QnsiWebhookError, match="must start with 'ML-DSA-65='"):
        _parse(headers=_headers(X_QNSI_Signature=header))


@pytest.mark.parametrize("length", [0, 1, 3308, 3310, 4627])
def test_wrong_length_signature_fails(length):
    header = "ML-DSA-65=" + base64.b64encode(b"\x00" * length).decode()
    with pytest.raises(QnsiWebhookError, match="3309 bytes"):
        _parse(headers=_headers(X_QNSI_Signature=header))


@pytest.mark.parametrize("encoded", ["not base64!", "QUJ", "A"])
def test_non_base64_signature_fails(encoded):
    with pytest.raises(QnsiWebhookError, match="not valid base64"):
        _parse(headers=_headers(X_QNSI_Signature="ML-DSA-65=" + encoded))


@pytest.mark.parametrize(
    "header",
    [
        "X-QNSI-Webhook-Id",
        "X-QNSI-Webhook-Timestamp",
        "X-QNSI-Signature",
        "X-QNSI-Signature-Key-Id",
    ],
)
@pytest.mark.parametrize("empty", [False, True])
def test_missing_each_required_header_fails(header, empty):
    headers = _headers()
    if empty:
        headers[header] = ""
    else:
        del headers[header]
    with pytest.raises(QnsiWebhookError, match=f"{header.lower()}' is missing"):
        _parse(headers=headers)


def test_skew_too_old_fails():
    with pytest.raises(QnsiWebhookError, match="too old"):
        _parse(now=NOW + timedelta(seconds=301))


def test_skew_in_future_fails():
    with pytest.raises(QnsiWebhookError, match="in the future"):
        _parse(now=NOW - timedelta(seconds=301))


def test_default_clock_rejects_the_2026_vector_as_stale():
    with pytest.raises(QnsiWebhookError, match=r"too old|in the future"):
        parse_qnsi_webhook(body=BODY, headers=_headers(), trusted_keys=VECTOR_KEYS)


@pytest.mark.parametrize(
    "timestamp", ["not-a-time", "2026-12-13T09:30:00.000", "2026-12-13", "13/12/2026"]
)
def test_unparseable_or_offsetless_timestamp_fails(timestamp):
    with pytest.raises(QnsiWebhookError, match="not a valid RFC 3339"):
        _parse(headers=_headers(X_QNSI_Webhook_Timestamp=timestamp))


def test_naive_now_is_rejected():
    with pytest.raises(QnsiWebhookError, match="timezone-aware"):
        _parse(now=NOW.replace(tzinfo=None))


def test_timestamp_offsets_normalize_to_utc():
    expected = datetime(2026, 12, 13, 9, 30, tzinfo=timezone.utc)
    assert _parse_iso8601_utc("2026-12-13T09:30:00Z") == expected
    assert _parse_iso8601_utc("2026-12-13T09:30:00z") == expected
    assert _parse_iso8601_utc("2026-12-13T17:30:00+08:00") == expected


def test_event_type_header_mismatch_fails():
    with pytest.raises(QnsiWebhookError, match="does not match body event_type"):
        _parse(headers=_headers(X_QNSI_Event_Type="security.threat.resolved.v1"))


# ---- input shape -------------------------------------------------------------------


@pytest.mark.parametrize("body", ["text", None, memoryview(b"{}")])
def test_body_must_be_bytes(body):
    with pytest.raises(QnsiWebhookError, match="body must be bytes"):
        _parse(body=body)


@pytest.mark.parametrize(
    "headers,expected",
    [
        (42, "mapping or"),
        ([("x-qnsi-webhook-id",)], "mapping or"),
        (["ab"], "mapping or"),
        ({"x-qnsi-webhook-id": 1}, "must be strings"),
        ({1: "value"}, "must be strings"),
    ],
)
def test_malformed_headers_fail(headers, expected):
    with pytest.raises(QnsiWebhookError, match=expected):
        _parse(headers=headers)


def test_conflicting_duplicate_headers_fail_and_equal_duplicates_pass():
    pairs = [*_headers().items(), ("x-qnsi-webhook-id", "another-id")]
    with pytest.raises(QnsiWebhookError, match="more than once"):
        _parse(headers=pairs)
    assert _parse(headers=[*_headers().items(), ("x-qnsi-webhook-id", VECTOR["webhookId"])])


@pytest.mark.parametrize(
    "keys,expected",
    [
        ([("k", b"")], "must be a mapping"),
        ({VECTOR["keyId"]: VECTOR_KEY[:-1]}, "must be 1952 bytes"),
        ({VECTOR["keyId"]: VECTOR["publicKey"]}, "must be 1952 bytes"),
    ],
)
def test_malformed_trusted_keys_fail(keys, expected):
    with pytest.raises(QnsiWebhookError, match=expected):
        _parse(trusted_keys=keys)


def test_bytearray_trusted_key_is_accepted():
    assert _parse(trusted_keys={VECTOR["keyId"]: bytearray(VECTOR_KEY)}).event_id


# ---- body parsing after a valid signature (signed here with liboqs) ---------------


@pytest.mark.parametrize("body", [b"[]", b'"text"', b"42", b"null", b"true"])
def test_validly_signed_non_object_json_fails(signer, body):
    sign, keys = signer
    with pytest.raises(QnsiWebhookError, match="must be a JSON object"):
        parse_qnsi_webhook(body=body, headers=sign(body), trusted_keys=keys, now=NOW)


@pytest.mark.parametrize("body", [b"{not json", b"\xff\xfe"])
def test_validly_signed_invalid_json_fails(signer, body):
    sign, keys = signer
    with pytest.raises(QnsiWebhookError, match="not valid JSON"):
        parse_qnsi_webhook(body=body, headers=sign(body), trusted_keys=keys, now=NOW)


@pytest.mark.parametrize(
    "document,expected",
    [
        ({"event_id": "e1"}, "'event_type'"),
        ({"event_type": "", "event_id": "e1"}, "'event_type'"),
        ({"event_type": 7, "event_id": "e1"}, "'event_type'"),
        ({"event_type": "t"}, "'event_id'"),
        ({"event_type": "t", "event_id": ["e1"]}, "'event_id'"),
        ({"event_type": "t", "event_id": "e1", "payload": [1]}, "'payload' must be"),
        ({"event_type": "t", "event_id": "e1", "tenant_id": 5}, "'tenant_id' must be"),
        ({"event_type": "t", "event_id": "e1", "occurred_at": 5}, "'occurred_at' must be"),
    ],
)
def test_validly_signed_malformed_event_fails(signer, document, expected):
    sign, keys = signer
    body = json.dumps(document).encode()
    with pytest.raises(QnsiWebhookError, match=expected):
        parse_qnsi_webhook(body=body, headers=sign(body), trusted_keys=keys, now=NOW)


def test_minimal_signed_event_defaults(signer):
    sign, keys = signer
    body = b'{"event_type":"t","event_id":"e1"}'
    event = parse_qnsi_webhook(body=body, headers=sign(body), trusted_keys=keys, now=NOW)
    assert event == QnsiWebhookEvent(
        webhook_id="wh-local",
        event_id="e1",
        event_type="t",
        occurred_at=None,
        tenant_id=None,
        api_version=None,
        payload={},
        key_id="local-test",
    )


# ---- the default key set -----------------------------------------------------------


def test_default_key_set_is_exactly_the_pinned_production_key():
    assert list(DEFAULT_WEBHOOK_KEYS) == [PRODUCTION_KEY_ID]
    key = DEFAULT_WEBHOOK_KEYS[PRODUCTION_KEY_ID]
    assert len(key) == 1952
    assert hashlib.sha3_256(key).hexdigest() == PRODUCTION_FINGERPRINT
    with pytest.raises(TypeError):
        DEFAULT_WEBHOOK_KEYS["attacker"] = VECTOR_KEY  # type: ignore[index]


def test_header_names_match_the_server_contract():
    assert dict(WEBHOOK_HEADERS) == {
        "id": "x-qnsi-webhook-id",
        "timestamp": "x-qnsi-webhook-timestamp",
        "event_type": "x-qnsi-event-type",
        "key_id": "x-qnsi-signature-key-id",
        "signature": "x-qnsi-signature",
    }


def test_deprecated_aliases_point_at_the_ml_dsa_verifier():
    assert qnsi.parse_qnsp_webhook is parse_qnsi_webhook
    assert qnsi.verify_qnsp_webhook_signature is verify_qnsi_webhook_signature


# ---- fail closed without a usable liboqs ------------------------------------------


def test_fails_closed_when_liboqs_binding_is_absent(monkeypatch):
    monkeypatch.setitem(sys.modules, "oqs", None)
    with pytest.raises(QnsiWebhookError, match=r"pip install 'qnsi\[crypto\]'"):
        _parse()


def test_fails_closed_when_liboqs_does_not_expose_ml_dsa_65(monkeypatch):
    unexposed = "QNSI-Test-Unexposed-Signature"
    assert unexposed not in oqs.get_enabled_sig_mechanisms()
    monkeypatch.setitem(_registry.SIGNATURE_ALGORITHMS, "ML-DSA-65", (unexposed,))
    with pytest.raises(QnsiWebhookError, match="cannot verify ML-DSA-65"):
        _parse()
