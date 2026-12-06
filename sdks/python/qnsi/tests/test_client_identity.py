"""The SDK identifies itself on every request it sends (2026-11-26)."""

from qnsi import QnsiClient
from qnsi._activation import SDK_VERSION, USER_AGENT, ApiKeyActivation


def test_owned_clients_send_the_sdk_user_agent():
    assert f"qnsi-python/{SDK_VERSION}" == USER_AGENT
    client = QnsiClient(api_key="qnsi_test_identity")
    try:
        assert client._http.headers["user-agent"] == USER_AGENT
    finally:
        client.close()
    activation = ApiKeyActivation(api_key="qnsi_test_identity")
    assert activation._http.headers["user-agent"] == USER_AGENT
