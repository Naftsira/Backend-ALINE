from typing import Any, Literal

from pydantic import BaseModel, Field


ScanStatus = Literal["match", "warning", "reject", "pending_review"]


class ScanLabelRequest(BaseModel):
    session_id: str | None = None
    image_url: str | None = None
    storage_path: str | None = None


class ScanLabelResponse(BaseModel):
    extracted_fields: dict[str, Any] = Field(default_factory=dict)
    confidence_score: float = 0.0
    raw_text: str | None = None


class ValidationIssue(BaseModel):
    field: str
    message: str
    expected: Any | None = None
    actual: Any | None = None
    severity: Literal["info", "warning", "error"] = "warning"


class ScanValidateRequest(BaseModel):
    session_id: str
    extracted_fields: dict[str, Any]
    purchase_order_id: str | None = None
    certificate_of_analysis_id: str | None = None


class ScanValidateResponse(BaseModel):
    initial_status: ScanStatus
    is_quarantined: bool = False
    confidence_score: float = 0.0
    extracted_fields: dict[str, Any] = Field(default_factory=dict)
    issues: list[ValidationIssue] = Field(default_factory=list)
