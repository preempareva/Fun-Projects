"""Settings from environment variables (or a .env file next to the api folder)."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="OPSPILOT_", extra="ignore")

    # The API connects as a role that cannot bypass row-level security...
    database_url: str = "postgresql+psycopg://opspilot_app:devapp@127.0.0.1:54329/opspilot"
    # ...and migrations run as the owner role, which creates tables and policies.
    migration_database_url: str = "postgresql+psycopg://opspilot:devpass@127.0.0.1:54329/opspilot"
    # signs session tokens; must be set to a long random value outside development
    jwt_secret: str = "dev-only-change-me-dev-only-change-me"
    session_hours: int = 12
    cookie_secure: bool = False
    # uploaded documents are stored here (swap for S3 behind storage.py)
    storage_dir: str = "../.storage"
    max_upload_mb: int = 15
    # document reading: "none" (rules only), "anthropic" or "ollama"
    ai_provider: str = "none"
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-opus-5-5"
    anthropic_effort: str = "low"  # extraction is simple; raise if fields are missed
    ollama_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "llama3.2"
    # run extraction jobs inside the API process right after upload (dev convenience)
    worker_inline: bool = True
    env: str = "development"


@lru_cache
def settings() -> Settings:
    return Settings()
