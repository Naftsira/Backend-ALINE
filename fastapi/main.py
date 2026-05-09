import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import auth, documents, explain, reports, scan
from app.core.config import settings


logger = logging.getLogger(__name__)

app = FastAPI(title="ALINE API", version="1.0.0")

allowed_origins = [
    origin.strip()
    for origin in settings.ALLOWED_ORIGINS.split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, tags=["auth"])
app.include_router(scan.router, tags=["scan"])
app.include_router(documents.router, tags=["documents"])
app.include_router(reports.router, tags=["reports"])
app.include_router(explain.router, prefix="/explain", tags=["explain"])


@app.on_event("startup")
async def startup_event() -> None:
    logger.info("ALINE FastAPI started")


@app.get("/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}
