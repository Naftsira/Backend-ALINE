from typing import Literal

from pydantic import BaseModel


ReportFormat = Literal["pdf", "excel"]


class ReportGenerateRequest(BaseModel):
    session_id: str
    format: ReportFormat = "pdf"


class ReportGenerateResponse(BaseModel):
    report_id: str
    session_id: str
    format: ReportFormat
    status: str
    download_url: str | None = None
