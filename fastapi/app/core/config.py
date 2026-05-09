from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    SUPABASE_URL: str
    SUPABASE_SERVICE_ROLE_KEY: str
    SUPABASE_JWT_SECRET: str
    AZURE_DOCUMENT_ENDPOINT: str
    AZURE_DOCUMENT_KEY: str
    AZURE_OPENAI_ENDPOINT: str
    AZURE_OPENAI_KEY: str
    AZURE_OPENAI_DEPLOYMENT: str = "gpt-4o-mini"
    REDIS_URL: str = "redis://redis:6379"
    ALLOWED_ORIGINS: str = ""
    INTERNAL_SECRET: str

    class Config:
        env_file = ".env"


settings = Settings()
