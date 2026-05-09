import os
from datetime import datetime, timedelta, timezone

import jwt
import pytest
from fastapi import HTTPException


os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service-role-key")
os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("AZURE_DOCUMENT_ENDPOINT", "https://example.cognitiveservices.azure.com/")
os.environ.setdefault("AZURE_DOCUMENT_KEY", "azure-document-key")
os.environ.setdefault("AZURE_OPENAI_ENDPOINT", "https://example.openai.azure.com/")
os.environ.setdefault("AZURE_OPENAI_KEY", "azure-openai-key")
os.environ.setdefault("INTERNAL_SECRET", "internal-secret")

from app.core.config import settings
from app.core.security import verify_jwt


def make_token(secret: str | None = None, expires_delta: timedelta | None = None) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": "user-123",
        "email": "inspector@example.com",
        "aud": "authenticated",
        "exp": now + (expires_delta or timedelta(hours=1)),
        "iat": now,
        "jti": "jwt-id-123",
        "user_metadata": {
            "role": "inspector",
            "company_id": "company-123",
        },
    }
    return jwt.encode(payload, secret or settings.SUPABASE_JWT_SECRET, algorithm="HS256")


def test_verify_jwt_valid_token_returns_payload():
    token = make_token()

    payload = verify_jwt(token)

    assert payload["sub"] == "user-123"
    assert payload["email"] == "inspector@example.com"
    assert payload["user_metadata"]["role"] == "inspector"
    assert payload["user_metadata"]["company_id"] == "company-123"


def test_verify_jwt_expired_token_raises_401():
    token = make_token(expires_delta=timedelta(minutes=-1))

    with pytest.raises(HTTPException) as exc_info:
        verify_jwt(token)

    assert exc_info.value.status_code == 401


def test_verify_jwt_invalid_signature_raises_401():
    token = make_token(secret="wrong-secret")

    with pytest.raises(HTTPException) as exc_info:
        verify_jwt(token)

    assert exc_info.value.status_code == 401
