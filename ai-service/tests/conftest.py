import socket
import pytest

_LOCAL_HOSTS = {None, "", "localhost", "127.0.0.1", "::1"}


def pytest_collection_modifyitems(config, items):
    if "live" in (config.getoption("-m") or ""):
        return
    skip = pytest.mark.skip(reason="live test consumes Gemini quota; run with `pytest -m live`")
    for item in items:
        if "live" in item.keywords:
            item.add_marker(skip)


@pytest.fixture(autouse=True)
def no_external_network(request, monkeypatch):
    if request.node.get_closest_marker("live") or request.node.get_closest_marker("integration"):
        return
    real_getaddrinfo = socket.getaddrinfo

    def guarded(host, *args, **kwargs):
        if host not in _LOCAL_HOSTS:
            raise socket.gaierror(f"unit test blocked external network lookup: {host}")
        return real_getaddrinfo(host, *args, **kwargs)

    monkeypatch.setattr(socket, "getaddrinfo", guarded)


def gateway_headers(
    user_id: int = 10,
    role: str = "EMPLOYEE",
    department_id: int | None = 1,
    secret: str = "test-gateway-secret",
) -> dict[str, str]:
    headers = {
        "X-User-Id": str(user_id),
        "X-User-Role": role,
        "X-Gateway-Secret": secret,
    }
    if department_id is not None:
        headers["X-Department-Id"] = str(department_id)
    return headers
