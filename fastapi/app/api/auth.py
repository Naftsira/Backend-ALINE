import logging
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.core.security import get_current_user
from app.core.supabase import get_supabase


logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth")


class VerifyResponse(BaseModel):
    user_id: str
    email: str | None = None
    role: str | None = None
    company_id: str | None = None
    full_name: str | None = None


def _get_user_metadata(user: dict[str, Any]) -> dict[str, Any]:
    return user.get("user_metadata") or {}


def _get_claim(user: dict[str, Any], key: str) -> Any:
    metadata = _get_user_metadata(user)
    return metadata.get(key) or user.get(key)


async def _log_user_login_once_today(user: dict[str, Any]) -> None:
    user_id = user.get("sub")
    company_id = _get_claim(user, "company_id")

    if not user_id or not company_id:
        return

    supabase = get_supabase()
    today_start = datetime.now(timezone.utc).replace(
        hour=0,
        minute=0,
        second=0,
        microsecond=0,
    )

    try:
        existing_log = (
            supabase.table("audit_logs")
            .select("id")
            .eq("user_id", user_id)
            .eq("action_type", "user_login")
            .gte("created_at", today_start.isoformat())
            .limit(1)
            .execute()
        )

        if existing_log.data:
            return

        supabase.table("audit_logs").insert(
            {
                "user_id": user_id,
                "company_id": company_id,
                "action_type": "user_login",
                "payload": {"source": "fastapi_auth_verify"},
            }
        ).execute()
    except Exception:
        logger.exception("Failed to write user_login audit log")


@router.post("/verify", response_model=VerifyResponse)
async def verify_auth(user: dict = Depends(get_current_user)) -> VerifyResponse:
    user_id = user.get("sub")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
        )

    try:
        profile_response = (
            get_supabase()
            .table("users")
            .select("full_name")
            .eq("id", user_id)
            .maybe_single()
            .execute()
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to load user profile",
        ) from exc

    await _log_user_login_once_today(user)

    profile = profile_response.data or {}

    return VerifyResponse(
        user_id=user_id,
        email=user.get("email"),
        role=_get_claim(user, "role"),
        company_id=_get_claim(user, "company_id"),
        full_name=profile.get("full_name"),
    )
