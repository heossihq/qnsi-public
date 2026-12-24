"""SDK activation - the standard end-user flow.

End-user customers authenticate with a `qnsp_pqc_*` API key issued from the
cloud portal. The SDK calls `/billing/v1/sdk/activate`, which:

1. Validates the API key against the tenant's billing record.
2. Returns the tier name + the limits dict (storage GB, API calls, enclaves
   enabled, etc.) for client-side enforcement.
3. Issues a short-lived activation token cached in memory; subsequent calls
   reuse the same token until ~1 minute before its stated expiry.

This mirrors `@heossihq/qnsi-sdk-activation`'s `activateSdk()` in the TypeScript SDKs.
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass
from importlib.metadata import PackageNotFoundError, version
from threading import RLock
from typing import Any

import httpx

from qnsi._errors import QnsiApiError, QnsiAuthError, QnsiNetworkError

DEFAULT_BASE_URL = "https://api.qnsi.heossi.com"
ACTIVATION_PATH = "/billing/v1/sdk/activate"
DEFAULT_TIMEOUT_SECONDS = 15.0
EXPIRY_BUFFER_SECONDS = 60.0
SDK_ID = "qnsi-python"


def _package_version() -> str:
    """The version this package ACTUALLY is, read from its installed metadata.

    This was a hand-typed literal, and it had drifted badly. On 2026-07-14 one package
    carried THREE different versions:

        pyproject.toml           0.4.1   (the truth - what pip installs)
        __init__.py __version__  0.4.0
        _activation SDK_VERSION  0.3.0   <- sent to OUR OWN backend on every activation

    So every Python activation had been reporting `sdkVersion: "0.3.0"` to billing-service:
    our adoption telemetry - which SDK versions are in the field - was simply wrong, and no
    gate could see it because the number agreed with nothing.

    Deriving it from importlib.metadata means it cannot drift again: it IS the installed
    version. The fallback only applies when running from a source tree that was never
    installed (in which case there is no released version to report).
    """
    try:
        return version("qnsi")
    except PackageNotFoundError:
        return "0.0.0+local"


SDK_VERSION = _package_version()
# Identifies the SDK on every request it sends (httpx would send "python-httpx/<v>").
USER_AGENT = f"qnsi-python/{SDK_VERSION}"


@dataclass(frozen=True)
class ActivationResult:
    """Decoded response from the activation handshake."""

    tenant_id: str
    tier: str
    limits: dict[str, Any]
    activation_token: str
    expires_at_epoch: float
    raw: dict[str, Any]


class ApiKeyActivation:
    """Activate a `qnsp_pqc_*` API key against billing-service.

    Cache refresh and invalidation are serialized across callers. This does
    not authorize concurrent mutation of caller-owned HTTP clients.
    """

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str = DEFAULT_BASE_URL,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        http_client: httpx.Client | None = None,
    ) -> None:
        if not api_key or not api_key.strip():
            raise ValueError(
                "api_key is required. Get a free QNSP API key at "
                "https://platform.qnsi.heossi.com/sign-in - no credit card required."
            )
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout
        self._http = http_client or httpx.Client(
            timeout=timeout, headers={"user-agent": USER_AGENT}
        )
        self._owned_http_client = http_client is None
        self._cached: ActivationResult | None = None
        self._lock = RLock()

    @property
    def base_url(self) -> str:
        return self._base_url

    @property
    def api_key_header(self) -> dict[str, str]:
        """Return the auth header dict for outbound service calls."""
        return {"authorization": f"Bearer {self._api_key}"}

    def get_activation(self) -> ActivationResult:
        """Return current activation, refreshing if expired or near-expired."""
        with self._lock:
            cached = self._cached
            now = time.time()
            if cached is not None and cached.expires_at_epoch - EXPIRY_BUFFER_SECONDS > now:
                return cached
            return self._refresh()

    @property
    def tenant_id(self) -> str:
        return self.get_activation().tenant_id

    @property
    def tier(self) -> str:
        return self.get_activation().tier

    @property
    def limits(self) -> dict[str, Any]:
        return self.get_activation().limits

    def has_feature(self, feature: str) -> bool:
        """Convenience: check a billing-side boolean limit (e.g. 'sseEnabled')."""
        return self.get_activation().limits.get(feature) is True

    def invalidate(self) -> None:
        """Drop the cached activation; next call re-mints."""
        with self._lock:
            self._cached = None

    def close(self) -> None:
        if self._owned_http_client:
            self._http.close()

    def __enter__(self) -> ApiKeyActivation:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    # ── internal ──────────────────────────────────────────────────────────

    def _refresh(self) -> ActivationResult:
        url = f"{self._base_url}{ACTIVATION_PATH}"
        try:
            response = self._http.post(
                url,
                json={
                    "sdkId": SDK_ID,
                    "sdkVersion": SDK_VERSION,
                    "runtime": "python",
                },
                headers={
                    "authorization": f"Bearer {self._api_key}",
                    "content-type": "application/json",
                },
                timeout=self._timeout,
                follow_redirects=False,
            )
        except httpx.RequestError as exc:
            raise QnsiNetworkError(
                f"Failed to reach QNSP activation endpoint at {url}: {exc}",
                cause=exc,
            ) from exc

        if response.status_code in (401, 403):
            body = _safe_json(response)
            message = (
                "QNSP rejected your API key. "
                "Get a free API key at https://platform.qnsi.heossi.com/identity/tokens"
            )
            if isinstance(body, dict):
                err = body.get("error") or body.get("message")
                if isinstance(err, str):
                    message = err
            raise QnsiAuthError(message, status_code=response.status_code)
        if response.status_code >= 300:
            raise QnsiApiError(
                f"activation failed: {response.text}",
                status_code=response.status_code,
                body=_safe_json(response),
            )

        body = _safe_json(response)
        if not isinstance(body, dict):
            raise QnsiApiError(
                "activation returned an unexpected response shape",
                status_code=response.status_code,
                body=body,
            )

        tenant_id = body.get("tenantId") or body.get("tenant_id")
        tier = body.get("tier") or body.get("planTier") or body.get("plan_tier")
        limits = body.get("limits") or {}
        token = (
            body.get("activationToken") or body.get("activation_token") or body.get("accessToken")
        )
        expires_in = body.get("expiresInSeconds", body.get("expires_in", 3600))
        try:
            lifetime = float(expires_in)
        except (TypeError, ValueError) as exc:
            raise QnsiApiError(
                "activation response has invalid expiry",
                status_code=response.status_code,
                body=body,
            ) from exc
        if isinstance(expires_in, bool) or not math.isfinite(lifetime) or lifetime <= 0:
            raise QnsiApiError(
                "activation response has invalid expiry",
                status_code=response.status_code,
                body=body,
            )

        if not isinstance(tenant_id, str) or not tenant_id:
            raise QnsiApiError(
                "activation response missing tenantId",
                status_code=response.status_code,
                body=body,
            )

        result = ActivationResult(
            tenant_id=tenant_id,
            tier=str(tier) if isinstance(tier, str) else "unknown",
            limits=limits if isinstance(limits, dict) else {},
            activation_token=token if isinstance(token, str) else "",
            expires_at_epoch=time.time() + lifetime,
            raw=body,
        )
        self._cached = result
        return result


def _safe_json(response: httpx.Response) -> object:
    try:
        return response.json()
    except (ValueError, TypeError):
        return None
