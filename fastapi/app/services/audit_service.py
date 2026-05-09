import logging
from typing import Any

from app.core.supabase import get_supabase


logger = logging.getLogger(__name__)


async def log(
    user_id: str,
    company_id: str,
    action: str,
    payload: dict[str, Any] | None = None,
    session_id: str | None = None,
    scan_result_id: str | None = None,
    ip_address: str | None = None,
) -> None:
    try:
        get_supabase().table("audit_logs").insert(
            {
                "user_id": user_id,
                "company_id": company_id,
                "action_type": action,
                "payload": payload or {},
                "session_id": session_id,
                "scan_result_id": scan_result_id,
                "ip_address": ip_address,
            }
        ).execute()
    except Exception:
        logger.exception("Failed to write audit log")
