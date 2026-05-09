import logging
from typing import Any, Literal

import httpx
from fastapi import APIRouter, Header, HTTPException, status
from pydantic import BaseModel

from app.core.config import settings
from app.core.supabase import get_supabase


logger = logging.getLogger(__name__)

router = APIRouter(prefix="/documents")


class ParseDocumentRequest(BaseModel):
    document_id: str


class ParseDocumentResponse(BaseModel):
    document_id: str
    parse_status: Literal["success", "failed"]


def _validate_internal_key(internal_key: str | None) -> None:
    if internal_key != settings.INTERNAL_SECRET:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid internal key",
        )


def _extract_signed_url(response: Any) -> str:
    if isinstance(response, dict):
        signed_url = (
            response.get("signedURL")
            or response.get("signedUrl")
            or response.get("signed_url")
        )
        if signed_url:
            return signed_url

        data = response.get("data")
        if isinstance(data, dict):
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


async def _download_document(storage_path: str) -> bytes:
    signed_url_response = (
        get_supabase()
        .storage
        .from_("documents")
        .create_signed_url(storage_path, 3600)
    )
    signed_url = _extract_signed_url(signed_url_response)

    async with httpx.AsyncClient(timeout=60) as client:
        response = await client.get(signed_url)
        response.raise_for_status()
        return response.content


def _parse_purchase_order(file_content: bytes) -> dict[str, Any]:
    # TODO(Hawali): implement real PO parser from OCR/extracted document content.
    return {
        "po_number": None,
        "supplier": None,
        "items": [],
    }


def _parse_certificate_of_analysis(file_content: bytes) -> dict[str, Any]:
    # TODO(Hawali): implement real CoA parser from OCR/extracted document content.
    return {
        "batch_number": None,
        "material_name": None,
        "expiry_date": None,
    }


def _parse_document(doc_type: str, file_content: bytes) -> dict[str, Any]:
    if doc_type == "purchase_order":
        return _parse_purchase_order(file_content)

    if doc_type == "certificate_of_analysis":
        return _parse_certificate_of_analysis(file_content)

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Unsupported document type",
    )


@router.post("/parse", response_model=ParseDocumentResponse)
async def parse_document(
    request: ParseDocumentRequest,
    x_internal_key: str | None = Header(default=None, alias="X-Internal-Key"),
) -> ParseDocumentResponse:
    _validate_internal_key(x_internal_key)

    supabase = get_supabase()
    document_response = (
        supabase
        .table("documents")
        .select("id, doc_type, storage_path")
        .eq("id", request.document_id)
        .maybe_single()
        .execute()
    )

    document = document_response.data
    if not document:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found",
        )

    try:
        supabase.table("documents").update(
            {"parse_status": "processing"}
        ).eq("id", request.document_id).execute()

        file_content = await _download_document(document["storage_path"])
        parsed_data = _parse_document(document["doc_type"], file_content)

        supabase.table("documents").update(
            {
                "parsed_data": parsed_data,
                "parse_status": "success",
            }
        ).eq("id", request.document_id).execute()

        return ParseDocumentResponse(
            document_id=request.document_id,
            parse_status="success",
        )
    except HTTPException:
        supabase.table("documents").update(
            {"parse_status": "failed"}
        ).eq("id", request.document_id).execute()
        return ParseDocumentResponse(
            document_id=request.document_id,
            parse_status="failed",
        )
    except Exception as exc:
        logger.exception("Failed to parse document %s", request.document_id)
        supabase.table("documents").update(
            {"parse_status": "failed"}
        ).eq("id", request.document_id).execute()
        return ParseDocumentResponse(
            document_id=request.document_id,
            parse_status="failed",
        )
