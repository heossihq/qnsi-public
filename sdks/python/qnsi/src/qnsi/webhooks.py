"""ML-DSA-65 verification and parsing for inbound QNSI webhooks.

Every webhook QNSI delivers is signed with ML-DSA-65 (FIPS 204, pure mode,
empty context) by the platform webhook signing key. Receivers verify with the
published PUBLIC key, so a receiver holds nothing secret and a leaked receiver
configuration cannot forge deliveries.

Headers (case-insensitive):

- ``X-QNSI-Webhook-Id``        delivery id, stable across retries (de-duplicate on it)
- ``X-QNSI-Webhook-Timestamp`` ISO-8601 UTC instant, e.g. ``2026-12-13T09:30:00.000Z``
- ``X-QNSI-Event-Type``        event type
- ``X-QNSI-Signature-Key-Id``  signing key id, e.g. ``qnsi-webhook-2026-12``
- ``X-QNSI-Signature``         ``ML-DSA-65=<base64 of the 3309-byte signature>``

The signed message binds the delivery id and timestamp to the exact body bytes::

    "qnsi-webhook-v1" LF <webhook id> LF <timestamp> LF <raw body>

Verify the **raw request body** before parsing JSON. Verification needs the
``qnsi[crypto]`` extra (liboqs); without it every verification fails closed.

Usage::

    from qnsi import parse_qnsi_webhook, QnsiWebhookError

    @app.post("/webhooks/qnsi")
    async def receive(request: Request):
        body = await request.body()
        try:
            event = parse_qnsi_webhook(body=body, headers=request.headers)
        except QnsiWebhookError as exc:
            raise HTTPException(400, str(exc))
        # event.webhook_id, event.event_type, event.event_id, event.payload - all typed
"""

from __future__ import annotations

import base64
import binascii
import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timezone
from types import MappingProxyType
from typing import Any

from qnsi._errors import QnsiWebhookError
from qnsi.crypto.sig import MlDsa

WEBHOOK_SIGNATURE_ALGORITHM = "ML-DSA-65"
WEBHOOK_SIGNATURE_VERSION = "qnsi-webhook-v1"
WEBHOOK_SIGNATURE_PREFIX = f"{WEBHOOK_SIGNATURE_ALGORITHM}="
DEFAULT_MAX_SKEW_SECONDS = 300.0

#: Lower-case header names used by QNSI webhook deliveries.
WEBHOOK_HEADERS: Mapping[str, str] = MappingProxyType(
    {
        "id": "x-qnsi-webhook-id",
        "timestamp": "x-qnsi-webhook-timestamp",
        "event_type": "x-qnsi-event-type",
        "key_id": "x-qnsi-signature-key-id",
        "signature": "x-qnsi-signature",
    }
)

# FIPS 204 ML-DSA-65 encodings.
ML_DSA_65_PUBLIC_KEY_BYTES = 1952
ML_DSA_65_SIGNATURE_BYTES = 3309

_INSTALL_HINT = (
    "ML-DSA-65 webhook verification requires the liboqs binding: "
    "install it with `pip install 'qnsi[crypto]'` (and a shared liboqs library)"
)

# Production QNSI webhook signing key, public half only.
# SHA3-256(public key) = 13a6d9493580040cd8c3b898be47631f9fe185013e9b79c9262655e20aa504e5
_PRODUCTION_KEY_ID = "qnsi-webhook-2026-12"
_PRODUCTION_PUBLIC_KEY_B64 = (
    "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"
)

#: The default trusted key set: exactly the production QNSI webhook signing key.
DEFAULT_WEBHOOK_KEYS: Mapping[str, bytes] = MappingProxyType(
    {_PRODUCTION_KEY_ID: base64.b64decode(_PRODUCTION_PUBLIC_KEY_B64, validate=True)}
)


@dataclass(frozen=True)
class QnsiWebhookEvent:
    """Verified, parsed inbound webhook event from QNSI."""

    webhook_id: str
    event_id: str
    event_type: str
    occurred_at: str | None
    tenant_id: str | None
    api_version: str | None
    payload: dict[str, Any]
    key_id: str


def webhook_signing_message(webhook_id: str, timestamp: str, body: bytes) -> bytes:
    """Return the exact bytes QNSI signs for one delivery."""
    prefix = f"{WEBHOOK_SIGNATURE_VERSION}\n{webhook_id}\n{timestamp}\n".encode()
    return prefix + bytes(body)


def verify_qnsi_webhook_signature(
    *,
    body: bytes,
    headers: Mapping[str, str] | Iterable[tuple[str, str]],
    trusted_keys: Mapping[str, bytes] | None = None,
    max_skew_seconds: float = DEFAULT_MAX_SKEW_SECONDS,
    now: datetime | None = None,
) -> str:
    """Verify the ML-DSA-65 signature and freshness of a raw webhook delivery.

    ``trusted_keys`` maps key id to raw 1952-byte ML-DSA-65 public key. When it
    is given, ONLY those keys are trusted; otherwise ``DEFAULT_WEBHOOK_KEYS``.

    Returns the key id that verified the delivery. Raises ``QnsiWebhookError``
    on any failure; it never returns without a successful ML-DSA-65 verify.
    """
    _require_bytes(body)
    found = _normalize_headers(headers)
    webhook_id = _required_header(found, "id")
    timestamp = _required_header(found, "timestamp")
    signature_header = _required_header(found, "signature")
    key_id = _required_header(found, "key_id")

    keys = DEFAULT_WEBHOOK_KEYS if trusted_keys is None else trusted_keys
    if not isinstance(keys, Mapping):
        raise QnsiWebhookError("trusted_keys must be a mapping of key id to public key bytes")
    public_key = keys.get(key_id)
    if public_key is None:
        raise QnsiWebhookError(f"unknown signing key id {key_id!r}")
    if (
        not isinstance(public_key, (bytes, bytearray))
        or len(public_key) != ML_DSA_65_PUBLIC_KEY_BYTES
    ):
        raise QnsiWebhookError(
            f"trusted key {key_id!r} must be {ML_DSA_65_PUBLIC_KEY_BYTES} bytes of "
            f"{WEBHOOK_SIGNATURE_ALGORITHM} public key"
        )

    signature = _decode_signature(signature_header)
    _check_freshness(timestamp, max_skew_seconds, now)

    message = webhook_signing_message(webhook_id, timestamp, body)
    if not _ml_dsa_65_verify(message, signature, bytes(public_key)):
        raise QnsiWebhookError("webhook signature mismatch")
    return key_id


def parse_qnsi_webhook(
    *,
    body: bytes,
    headers: Mapping[str, str] | Iterable[tuple[str, str]],
    trusted_keys: Mapping[str, bytes] | None = None,
    max_skew_seconds: float = DEFAULT_MAX_SKEW_SECONDS,
    now: datetime | None = None,
) -> QnsiWebhookEvent:
    """Verify the delivery, then parse the JSON body into a typed event.

    The body is parsed only after the signature has verified. Raises
    ``QnsiWebhookError`` for any verification or parsing failure.
    """
    key_id = verify_qnsi_webhook_signature(
        body=body,
        headers=headers,
        trusted_keys=trusted_keys,
        max_skew_seconds=max_skew_seconds,
        now=now,
    )
    found = _normalize_headers(headers)

    try:
        parsed = json.loads(body)
    except ValueError as exc:
        raise QnsiWebhookError(f"webhook body is not valid JSON: {exc}") from exc
    if not isinstance(parsed, dict):
        raise QnsiWebhookError("webhook body must be a JSON object")

    event_type = parsed.get("event_type")
    event_id = parsed.get("event_id")
    if not isinstance(event_type, str) or not event_type:
        raise QnsiWebhookError("webhook body missing required string 'event_type'")
    if not isinstance(event_id, str) or not event_id:
        raise QnsiWebhookError("webhook body missing required string 'event_id'")
    header_event_type = found.get(WEBHOOK_HEADERS["event_type"])
    if header_event_type is not None and header_event_type != event_type:
        raise QnsiWebhookError(
            f"X-QNSI-Event-Type {header_event_type!r} does not match body "
            f"event_type {event_type!r}"
        )

    payload = parsed.get("payload", {})
    if not isinstance(payload, dict):
        raise QnsiWebhookError("webhook 'payload' must be a JSON object")

    return QnsiWebhookEvent(
        webhook_id=_required_header(found, "id"),
        event_id=event_id,
        event_type=event_type,
        occurred_at=_optional_string(parsed, "occurred_at"),
        tenant_id=_optional_string(parsed, "tenant_id"),
        api_version=_optional_string(parsed, "api_version"),
        payload=payload,
        key_id=key_id,
    )


def _require_bytes(body: object) -> None:
    if not isinstance(body, (bytes, bytearray)):
        raise QnsiWebhookError("body must be bytes (the raw request body)")


def _normalize_headers(
    headers: Mapping[str, str] | Iterable[tuple[str, str]],
) -> dict[str, str]:
    """Lower-case header names; reject conflicting duplicates instead of picking one."""
    items = headers.items() if isinstance(headers, Mapping) else headers
    try:
        pairs = list(items)
    except TypeError as exc:
        raise QnsiWebhookError("headers must be a mapping or (name, value) pairs") from exc
    normalized: dict[str, str] = {}
    for pair in pairs:
        if not isinstance(pair, tuple) or len(pair) != 2:
            raise QnsiWebhookError("headers must be a mapping or (name, value) pairs")
        name, value = pair
        if not isinstance(name, str) or not isinstance(value, str):
            raise QnsiWebhookError("header names and values must be strings")
        key = name.lower()
        if key in normalized and normalized[key] != value:
            raise QnsiWebhookError(f"header {name!r} appears more than once with different values")
        normalized[key] = value
    return normalized


def _required_header(found: Mapping[str, str], field: str) -> str:
    name = WEBHOOK_HEADERS[field]
    value = found.get(name)
    if not value:
        raise QnsiWebhookError(f"required webhook header {name!r} is missing")
    return value


def _optional_string(parsed: Mapping[str, Any], field: str) -> str | None:
    value = parsed.get(field)
    if value is None:
        return None
    if not isinstance(value, str):
        raise QnsiWebhookError(f"webhook body field {field!r} must be a string")
    return value


def _decode_signature(signature_header: str) -> bytes:
    if not signature_header.startswith(WEBHOOK_SIGNATURE_PREFIX):
        raise QnsiWebhookError(
            f"signature header must start with {WEBHOOK_SIGNATURE_PREFIX!r}"
        )
    encoded = signature_header[len(WEBHOOK_SIGNATURE_PREFIX) :]
    try:
        signature = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise QnsiWebhookError("signature is not valid base64") from exc
    if len(signature) != ML_DSA_65_SIGNATURE_BYTES:
        raise QnsiWebhookError(
            f"{WEBHOOK_SIGNATURE_ALGORITHM} signature must be {ML_DSA_65_SIGNATURE_BYTES} "
            f"bytes (got {len(signature)})"
        )
    return signature


def _check_freshness(timestamp: str, max_skew_seconds: float, now: datetime | None) -> None:
    try:
        sent_at = _parse_iso8601_utc(timestamp)
    except ValueError as exc:
        raise QnsiWebhookError(
            f"X-QNSI-Webhook-Timestamp is not a valid RFC 3339 timestamp: {timestamp!r}"
        ) from exc
    current = now if now is not None else datetime.now(tz=timezone.utc)
    if current.tzinfo is None:
        raise QnsiWebhookError("now must be a timezone-aware datetime")
    age = (current - sent_at).total_seconds()
    if age > max_skew_seconds:
        raise QnsiWebhookError(
            f"webhook is too old ({age:.0f} s > {max_skew_seconds:.0f} s) - possible replay"
        )
    if -age > max_skew_seconds:
        raise QnsiWebhookError(
            f"webhook timestamp is in the future by {-age:.0f} s - clock skew or forgery"
        )


def _parse_iso8601_utc(value: str) -> datetime:
    """Parse an RFC 3339 timestamp into a UTC-aware datetime.

    Accepts ``Z`` and numeric offsets. A timestamp without an offset is
    rejected: its instant is ambiguous.
    """
    if value.endswith(("Z", "z")):
        value = value[:-1] + "+00:00"
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError("timestamp has no UTC offset")
    return parsed.astimezone(timezone.utc)


def _ml_dsa_65_verify(message: bytes, signature: bytes, public_key: bytes) -> bool:
    """ML-DSA-65 pure-mode verify with an empty context, via liboqs. Fails closed."""
    try:
        verifier = MlDsa(WEBHOOK_SIGNATURE_ALGORITHM)
    except ImportError as exc:
        raise QnsiWebhookError(_INSTALL_HINT) from exc
    except RuntimeError as exc:
        raise QnsiWebhookError(
            f"the installed liboqs cannot verify {WEBHOOK_SIGNATURE_ALGORITHM}: {exc}"
        ) from exc
    with verifier:
        return verifier.verify(message, signature, public_key)
