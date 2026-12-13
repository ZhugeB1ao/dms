"""Gateway caller identity and internal service token verification."""
import hmac
from dataclasses import dataclass
from typing import Mapping, Optional

from fastapi import HTTPException

from . import config as cfg

VALID_ROLES = frozenset({"ADMIN", "MANAGER", "EMPLOYEE"})


@dataclass(frozen=True)
class Caller:
    user_id: int
    role: str
    department_id: Optional[int] = None

    @property
    def userId(self) -> int:
        return self.user_id

    @property
    def departmentId(self) -> Optional[int]:
        return self.department_id


def _const_eq(actual: str, expected: str) -> bool:
    return hmac.compare_digest(actual.encode("utf-8"), expected.encode("utf-8"))


def _parse_positive_int(raw: Optional[str], field_name: str) -> int:
    if raw is None or not str(raw).strip():
        raise HTTPException(status_code=401, detail=f"Missing required identity header: {field_name}")
    try:
        value = int(str(raw).strip())
    except ValueError:
        raise HTTPException(status_code=401, detail=f"Invalid integer header: {field_name}") from None
    if value <= 0:
        raise HTTPException(status_code=401, detail=f"Invalid positive integer header: {field_name}")
    return value


def _parse_department_id(raw: Optional[str], role: str) -> Optional[int]:
    cleaned = (raw or "").strip()
    if role == "ADMIN":
        if not cleaned or cleaned == "0":
            return None
        try:
            value = int(cleaned)
        except ValueError:
            raise HTTPException(status_code=401, detail="Invalid integer header: X-Department-Id") from None
        if value < 0:
            raise HTTPException(status_code=401, detail="Invalid integer header: X-Department-Id")
        return None if value == 0 else value
    return _parse_positive_int(raw, "X-Department-Id")


def _verify_gateway_secret(headers: Mapping[str, str]) -> None:
    expected = cfg.GATEWAY_SHARED_SECRET
    if not expected:
        raise HTTPException(status_code=401, detail="Gateway shared secret is not configured")
    provided = headers.get("X-Gateway-Secret")
    if provided is None or not _const_eq(provided, expected):
        raise HTTPException(status_code=401, detail="Invalid or missing gateway secret")


def require_gateway_caller(headers: Mapping[str, str]) -> Caller:
    """Authenticate caller headers injected by api-gateway."""
    _verify_gateway_secret(headers)
    user_id = _parse_positive_int(headers.get("X-User-Id"), "X-User-Id")
    raw_role = (headers.get("X-User-Role") or "").strip().upper()
    if raw_role not in VALID_ROLES:
        raise HTTPException(status_code=401, detail="Invalid or missing X-User-Role")
    department_id = _parse_department_id(headers.get("X-Department-Id"), raw_role)
    return Caller(user_id=user_id, role=raw_role, department_id=department_id)


def verify_internal_token(headers: Mapping[str, str]) -> bool:
    """Constant-time verification for X-Internal-Token; fails closed if INTERNAL_TOKEN is blank."""
    expected = cfg.INTERNAL_TOKEN
    if not expected:
        return False
    provided = headers.get("X-Internal-Token")
    if provided is None:
        return False
    return _const_eq(provided, expected)


def require_internal_or_admin(headers: Mapping[str, str]) -> Optional[Caller]:
    """Allow requests with valid X-Internal-Token or authenticated ADMIN gateway caller."""
    if "X-Internal-Token" in headers or "x-internal-token" in headers:
        if not verify_internal_token(headers):
            raise HTTPException(status_code=401, detail="Invalid internal service token")
        return None

    caller = require_gateway_caller(headers)
    if caller.role != "ADMIN":
        raise HTTPException(status_code=403, detail="ADMIN role or internal service token required")
    return caller
