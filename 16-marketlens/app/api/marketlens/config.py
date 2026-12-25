"""Settings from environment variables (or a .env file next to the api folder)."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="MARKETLENS_", extra="ignore")

    # The API connects as a role that cannot bypass row-level security...
    database_url: str = "postgresql+psycopg://marketlens_app:devapp@127.0.0.1:54330/marketlens"
    # ...and migrations run as the owner role, which creates tables and policies.
    migration_database_url: str = "postgresql+psycopg://marketlens:devpass@127.0.0.1:54330/marketlens"
    jwt_secret: str = "dev-only-change-me-dev-only-change-me"
    session_hours: int = 12
    cookie_secure: bool = False
    # market data: "yahoo" tries Yahoo Finance's public chart endpoint (unofficial, delayed, personal use)
    # and falls back to SAMPLE data per symbol; "sample" never calls out
    market_provider: str = "yahoo"
    yahoo_url: str = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
    yahoo_delay_seconds: float = 1.5  # pause between symbols, to be polite
    yahoo_cache_minutes: int = 30  # do not refetch a symbol more often than this
    # news headlines from Google News (India edition) RSS: free, no key; "false" never calls out
    news_enabled: bool = True
    # NSE's own website (announcements, results, insider trades, bulk/block deals, price bands). Off by default:
    # NSE does not offer this as an API, blocks automated clients and its terms restrict it. Turn on for personal use.
    nse_data: bool = False
    info_cache_minutes: int = 180  # do not refetch news or NSE data for a symbol more often than this
    # optional AI analyst: "none" (rule answers only), "anthropic" or "ollama"
    ai_provider: str = "none"
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-opus-5-5"
    anthropic_effort: str = "low"
    ollama_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "llama3.2"
    # run background jobs inside the API process right after they are queued (dev convenience)
    worker_inline: bool = True
    env: str = "development"


@lru_cache
def settings() -> Settings:
    return Settings()
