from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel

from app.core.security import get_current_user
from app.core.supabase import get_supabase
from app.services import audit_service, report_generator


router = APIRouter(prefix="/reports")


class GenerateReportRequest(BaseModel):
    session_id: str
    format: Literal["pdf"] = "pdf"


class GenerateReportResponse(BaseModel):
    id: str
    report_number: str
    format: str
    download_url: str
    url_expires_at: str
    generated_at: str


def _get_claim(user: dict[str, Any], key: str) -> Any:
    metadata = user.get("user_metadata") or {}
    return metadata.get(key) or user.get(key)


def _require_role(user: dict[str, Any], *roles: str) -> None:
    if _get_claim(user, "role") not in roles:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden. Required role: {' or '.join(roles)}",
        )


def _today_start() -> datetime:
    return datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)


def _date_code(value: datetime) -> str:
    return value.strftime("%Y%m%d")


def _format_date(value: str | None) -> str:
    if not value:
        return "-"
    return value


async def _generate_report_number(company_id: str) -> str:
    today_start = _today_start()
    response = (
        get_supabase()
        .table("reports")
        .select("id", count="exact")
        .eq("company_id", company_id)
        .gte("created_at", today_start.isoformat())
        .execute()
    )
    count = response.count or 0
    return f"RPT-{_date_code(today_start)}-{str(count + 1).zfill(4)}"


def _get_signed_url(bucket: str, path: str, expires_in: int = 3600) -> str:
    response = get_supabase().storage.from_(bucket).create_signed_url(path, expires_in)

    if isinstance(response, dict):
        data = response.get("data") if isinstance(response.get("data"), dict) else response
        signed_url = (
            data.get("signedURL")
            or data.get("signedUrl")
            or data.get("signed_url")
        )
        if signed_url:
            return signed_url

    signed_url = (
        getattr(response, "signed_url", None)
        or getattr(response, "signedURL", None)
        or getattr(response, "signedUrl", None)
    )
    if signed_url:
        return signed_url

    raise HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail="Failed to create signed URL",
    )


def _upload_report(path: str, pdf_bytes: bytes) -> None:
    response = (
        get_supabase()
        .storage
        .from_("reports")
        .upload(
            path,
            pdf_bytes,
            {
                "content-type": "application/pdf",
                "upsert": "false",
            },
        )
    )

    if isinstance(response, dict) and response.get("error"):
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to upload report",
        )


async def _load_report_data(session_id: str, company_id: str) -> dict[str, Any]:
    supabase = get_supabase()
    session_response = (
        supabase
        .table("verification_sessions")
        .select("*")
        .eq("id", session_id)
        .eq("company_id", company_id)
        .maybe_single()
        .execute()
    )
    session = session_response.data
    if not session:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Session not found",
        )

    if session.get("status") != "locked":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Session must be locked before generating report",
        )

    scans_response = (
        supabase
        .table("scan_results")
        .select("*")
        .eq("session_id", session_id)
        .order("created_at")
        .execute()
    )
    company_response = (
        supabase
        .table("companies")
        .select("*")
        .eq("id", company_id)
        .maybe_single()
        .execute()
    )
    po_response = (
        supabase
        .table("documents")
        .select("parsed_data")
        .eq("id", session.get("po_document_id"))
        .maybe_single()
        .execute()
    )
    inspector_response = (
        supabase
        .table("users")
        .select("id, email, full_name")
        .eq("id", session.get("created_by"))
        .maybe_single()
        .execute()
    )

    scans = scans_response.data or []
    supervisor_id = next(
        (scan.get("supervisor_id") for scan in scans if scan.get("supervisor_id")),
        None,
    )
    supervisor = {}
    if supervisor_id:
        supervisor_response = (
            supabase
            .table("users")
            .select("id, email, full_name")
            .eq("id", supervisor_id)
            .maybe_single()
            .execute()
        )
        supervisor = supervisor_response.data or {}

    summary = {"total": len(scans), "match": 0, "warning": 0, "reject": 0}
    for scan in scans:
        scan_status = scan.get("final_status") or scan.get("initial_status")
        if scan_status in summary:
            summary[scan_status] += 1

    po_data = (po_response.data or {}).get("parsed_data") or {}

    return {
        "session": session,
        "scans": scans,
        "company": company_response.data or {"name": "-"},
        "inspector": inspector_response.data or {},
        "supervisor": supervisor,
        "summary": summary,
        "po_number": po_data.get("po_number"),
    }


@router.post("/generate", response_model=GenerateReportResponse, status_code=201)
async def generate_report(
    report_request: GenerateReportRequest,
    request: Request,
    user: dict = Depends(get_current_user),
) -> GenerateReportResponse:
    _require_role(user, "qc_supervisor", "admin")

    company_id = _get_claim(user, "company_id")
    report_number = await _generate_report_number(company_id)
    generated_at = datetime.now(timezone.utc)
    session_data = await _load_report_data(report_request.session_id, company_id)
    if not session_data.get("supervisor"):
        supervisor_response = (
            get_supabase()
            .table("users")
            .select("id, email, full_name")
            .eq("id", user.get("sub"))
            .maybe_single()
            .execute()
        )
        session_data["supervisor"] = supervisor_response.data or {}

    session_data.update(
        {
            "report_number": report_number,
            "generated_date": generated_at.date().isoformat(),
        }
    )

    pdf_bytes = report_generator.generate_report(session_data)
    session_code = session_data["session"].get("session_code") or report_request.session_id
    storage_path = f"{company_id}/{session_code}/{report_number}.pdf"
    _upload_report(storage_path, pdf_bytes)

    url_expires_at = generated_at + timedelta(hours=1)
    download_url = _get_signed_url("reports", storage_path, expires_in=3600)

    insert_response = (
        get_supabase()
        .table("reports")
        .insert(
            {
                "company_id": company_id,
                "session_id": report_request.session_id,
                "generated_by": user.get("sub"),
                "report_number": report_number,
                "format": report_request.format,
                "storage_path": storage_path,
                "generated_at": generated_at.isoformat(),
            }
        )
        .select("id")
        .single()
        .execute()
    )

    await audit_service.log(
        user_id=user.get("sub"),
        company_id=company_id,
        action="report_generated",
        payload={
            "report_id": insert_response.data["id"],
            "report_number": report_number,
            "format": report_request.format,
            "storage_path": storage_path,
        },
        session_id=report_request.session_id,
        ip_address=request.client.host if request.client else None,
    )

    return GenerateReportResponse(
        id=insert_response.data["id"],
        report_number=report_number,
        format=report_request.format,
        download_url=download_url,
        url_expires_at=url_expires_at.isoformat(),
        generated_at=generated_at.isoformat(),
    )
