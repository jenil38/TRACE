"""Application configuration (12-factor, env-driven)."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

API_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"), env_prefix="ECI_", extra="ignore"
    )

    # --- app ---
    app_name: str = "TRACE - Evidence Intelligence Platform"
    environment: str = "development"
    debug: bool = True
    api_prefix: str = "/api/v1"
    # localhost and 127.0.0.1 are different origins to a browser, so both
    # spellings must be listed or local development fails CORS confusingly.
    cors_origins: list[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3111",
        "http://127.0.0.1:3111",
    ]

    # --- database ---
    # PostgreSQL + pgvector is the production target. SQLite is supported so the
    # whole stack runs and is testable without a database server; the vector
    # column and similarity search adapt per dialect (see db/types.py).
    database_url: str = f"sqlite:///{(API_ROOT / 'storage' / 'eci.db').as_posix()}"

    # --- auth ---
    jwt_secret: str = "dev-secret-change-me-in-production"
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 30
    refresh_token_days: int = 7

    # --- storage ---
    storage_dir: Path = API_ROOT / "storage" / "documents"
    max_upload_mb: int = 50

    # --- ingestion ---
    ocr_engine: str = "auto"  # auto | tesseract | none
    text_layer_floor: float = 0.05  # below this coverage a page is a scan
    ocr_confidence_floor: float = 0.55
    chunk_strategy: str = "structure"  # structure | fixed
    chunk_target_tokens: int = 320
    chunk_max_tokens: int = 640
    chunk_overlap_tokens: int = 48

    # --- intelligence ---
    embedding_provider: str = "local"  # local | openai
    embedding_model: str = "eci-local-hashing-v1"
    embedding_dim: int = 384
    openai_api_key: str | None = None

    generator_provider: str = "extractive"  # extractive | anthropic | openai
    anthropic_api_key: str | None = None
    generator_model: str = "claude-sonnet-5"

    # --- thresholds (docs/03 §3) ---
    tau_auto: float = 0.92
    tau_review: float = 0.70

    # A relevance threshold is only meaningful against the scorer it was
    # calibrated for. Phase 1 specified 0.35 for a trained dense model; measured
    # against the local hashing embedder with union scoring, relevant passages
    # score 0.38-0.79 and irrelevant ones 0.03-0.12, so 0.25 sits between the two
    # populations with margin on both sides.
    # **Re-measure this if you change embedding_provider** - the separation test
    # in tests/api/test_retrieval_quality.py is what proves it still holds.
    tau_retrieval: float = 0.25
    retrieval_top_k: int = 8
    retrieval_candidates: int = 50
    max_context_chars: int = 12000

    # --- security ---
    rate_limit_enabled: bool = True
    #: Refused at upload time regardless of declared MIME type.
    blocked_extensions: list[str] = [
        ".exe", ".dll", ".so", ".bat", ".cmd", ".sh", ".ps1", ".js", ".jar",
        ".msi", ".scr", ".com", ".vbs",
    ]

    # --- evaluation ---
    eval_default_top_k: int = 8

    # --- worker ---
    worker_poll_seconds: float = 1.0
    worker_max_attempts: int = 3
    # Run the job loop on a thread inside the API process. For single-process
    # hosting only (one free web service, no separate worker); the separate
    # worker process remains the default everywhere else.
    embedded_worker: bool = False

    @property
    def is_postgres(self) -> bool:
        return self.database_url.startswith("postgres")


DEV_SECRET = "dev-secret-change-me-in-production"


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    # A default signing key outside development is a silent total compromise of
    # every token, so refuse to start rather than run insecurely.
    if settings.environment not in {"development", "test"} and (
        settings.jwt_secret == DEV_SECRET or len(settings.jwt_secret) < 32
    ):
        raise RuntimeError(
            "ECI_JWT_SECRET must be set to a unique value of at least 32 "
            f"characters when ECI_ENVIRONMENT is '{settings.environment}'."
        )
    settings.storage_dir.mkdir(parents=True, exist_ok=True)
    (API_ROOT / "storage").mkdir(parents=True, exist_ok=True)
    return settings


settings = get_settings()
