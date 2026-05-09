import base64
import binascii
import hashlib
import logging
from typing import Any, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.redis import cache_get, cache_set
from app.core.security import get_current_user
from app.core.supabase import get_supabase
from app.services import audit_service, azure_ocr, gpt_explainer, validator


logger = logging.getLogger(__name__)

router = APIRouter(prefix="/scan")


ScanStatus = Literal["match", "warning", "reject", "pending_review"]


class ScanRequest(BaseModel):
    session_id: str
    image_base64: str | None = None
    is_manual_input: bool = False


class ScanLabelResponse(BaseModel):
    scan_id: str
    extracted_fields: dict[str, Any] = Field(default_factory=dict)
    confidence_score: float
    field_confidences: dict[str, float] = Field(default_factory=dict)
    submit_enabled: bool


class ScanValidateRequest(BaseModel):
    scan_id: str
    coa_document_id: str


class ScanValidateResponse(BaseModel):
    scan_id: str
    initial_status: ScanStatus
    is_quarantined: bool
    rule_results: list[dict[str, Any]] = Field(default_factory=list)
    ai_explanation: str
    submit_enabled: bool = True


def _get_claim(user: dict[str, Any], key: str) -> Any:
    metadata = user.get("user_metadata") or {}
    return metadata.get(key) or user.get(key)


def _require_role(user: dict[str, Any], *roles: str) -> None:
    if _get_claim(user, "role") not in roles:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Forbidden. Required role: {' or '.join(roles)}",
        )


def _decode_image_base64(image_base64: str | None) -> bytes:
    if not image_base64:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="image_base64 is required",
        )

    encoded = image_base64.split(",", 1)[1] if "," in image_base64 else image_base64

    try:
        return base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid image_base64",
        ) from exc


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


async def _get_open_session(session_id: str, company_id: str) -> dict[str, Any]:
    response = (
        get_supabase()
        .table("verification_sessions")
        .select("*")
        .eq("id", session_id)
        .eq("company_id", company_id)
        .maybe_single()
        .execute()
    )

    session = response.data
    if not session:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Session not found",
        )

    if session.get("status") == "locked":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Session is locked",
        )

    return session


async def _emit_scan_created(payload: dict[str, Any]) -> None:
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            await client.post(
                "http://express:3001/internal/emit-scan-created",
                json=payload,
                headers={"X-Internal-Key": settings.INTERNAL_SECRET},
            )
    except Exception:
        logger.exception("Failed to emit scan created event")


@router.post("/label", response_model=ScanLabelResponse)
async def scan_label(
    scan_request: ScanRequest,
    user: dict = Depends(get_current_user),
) -> ScanLabelResponse:
    _require_role(user, "inspector", "admin")

    company_id = _get_claim(user, "company_id")
    await _get_open_session(scan_request.session_id, company_id)

    ocr_result: dict[str, Any]
    if scan_request.is_manual_input:
        ocr_result = {
            "ocr_raw_data": {},
            "extracted_fields": {},
            "field_confidences": {},
            "confidence_score": 100.0,
        }
    else:
        image_bytes = _decode_image_base64(scan_request.image_base64)
        cache_key = f"ocr:{_sha256(scan_request.image_base64 or '')}"
        cached_result = await cache_get(cache_key)

        if cached_result:
            ocr_result = cached_result
        else:
            ocr_result = await azure_ocr.extract_label(image_bytes)
            await cache_set(cache_key, ocr_result, ttl=3600)

    confidence_score = float(ocr_result.get("confidence_score") or 0.0)
    field_confidences = ocr_result.get("field_confidences") or {}
    extracted_fields = ocr_result.get("extracted_fields") or {}
    ocr_raw_data = ocr_result.get("ocr_raw_data") or {}

    insert_response = (
        get_supabase()
        .table("scan_results")
        .insert(
            {
                "session_id": scan_request.session_id,
                "inspector_id": user.get("sub"),
                "ocr_raw_data": ocr_raw_data,
                "extracted_fields": extracted_fields,
                "confidence_score": confidence_score,
                "initial_status": "pending_review",
                "is_manual_input": scan_request.is_manual_input,
            }
        )
        .select("id")
        .single()
        .execute()
    )

    return ScanLabelResponse(
        scan_id=insert_response.data["id"],
        extracted_fields=extracted_fields,
        confidence_score=confidence_score,
        field_confidences=field_confidences,
        submit_enabled=confidence_score >= 70,
    )


@router.post("/validate", response_model=ScanValidateResponse)
async def validate_scan(
    scan_request: ScanValidateRequest,
    request: Request,
    user: dict = Depends(get_current_user),
) -> ScanValidateResponse:
    scan_response = (
        get_supabase()
        .table("scan_results")
        .select("*")
        .eq("id", scan_request.scan_id)
        .maybe_single()
        .execute()
    )
    scan_result = scan_response.data
    if not scan_result:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Scan result not found",
        )

    company_id = _get_claim(user, "company_id")
    session_response = (
        get_supabase()
        .table("verification_sessions")
        .select("*")
        .eq("id", scan_result["session_id"])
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

    coa_response = (
        get_supabase()
        .table("documents")
        .select("id, parsed_data")
        .eq("id", scan_request.coa_document_id)
        .eq("company_id", company_id)
        .eq("doc_type", "certificate_of_analysis")
        .maybe_single()
        .execute()
    )
    coa_document = coa_response.data
    if not coa_document:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="CoA document not found",
        )

    po_response = (
        get_supabase()
        .table("documents")
        .select("id, parsed_data")
        .eq("id", session["po_document_id"])
        .eq("company_id", company_id)
        .maybe_single()
        .execute()
    )
    po_document = po_response.data
    if not po_document:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="PO document not found",
        )

    extracted_fields = scan_result.get("extracted_fields") or {}
    validation_result = validator.validate(
        extracted_fields,
        po_document.get("parsed_data") or {},
        coa_document.get("parsed_data") or {},
    )
    ai_explanation = await gpt_explainer.explain(extracted_fields, validation_result)

    initial_status = validation_result.get("status") or "pending_review"
    is_quarantined = bool(validation_result.get("is_quarantined"))
    rule_results = validation_result.get("rule_results") or []

    update_response = (
        get_supabase()
        .table("scan_results")
        .update(
            {
                "initial_status": initial_status,
                "is_quarantined": is_quarantined,
                "ai_explanation": ai_explanation,
                "coa_document_id": scan_request.coa_document_id,
            }
        )
        .eq("id", scan_request.scan_id)
        .select("*")
        .single()
        .execute()
    )
    updated_scan = update_response.data

    await audit_service.log(
        user_id=user.get("sub"),
        company_id=company_id,
        action="scan_submitted",
        payload={
            "scan_id": scan_request.scan_id,
            "coa_document_id": scan_request.coa_document_id,
            "initial_status": initial_status,
            "is_quarantined": is_quarantined,
        },
        session_id=session["id"],
        scan_result_id=scan_request.scan_id,
        ip_address=request.client.host if request.client else None,
    )

    await _emit_scan_created(
        {
            "session_id": session["id"],
            "scan_id": updated_scan["id"],
            "initial_status": initial_status,
            "is_quarantined": is_quarantined,
            "extracted_fields": extracted_fields,
        }
    )

    return ScanValidateResponse(
        scan_id=scan_request.scan_id,
        initial_status=initial_status,
        is_quarantined=is_quarantined,
        rule_results=rule_results,
        ai_explanation=ai_explanation,
        submit_enabled=True,
    )
