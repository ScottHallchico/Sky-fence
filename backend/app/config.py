"""Application configuration loaded from environment variables / .env."""

from functools import lru_cache
from pathlib import Path
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    """Typed configuration settings for SkyFence backend."""

    model_config = SettingsConfigDict(
        env_file=(str(REPO_ROOT / ".env"), str(BACKEND_ROOT / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "SkyFence Airspace Safety & Incident-Response API"
    app_version: str = "0.2.0-full"
    backend_host: str = "127.0.0.1"
    backend_port: int = Field(default=8000, ge=1, le=65535)
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
        ]
    )

    simulation_hz: int = Field(default=30, ge=10, le=120)
    random_seed: int = Field(default=42, ge=0)
    default_scenario_id: str = "airport-demo-01"
    control_timeout_s: float = Field(default=1.5, ge=0.0, le=30.0)

    # Persistence
    database_url: str = f"sqlite:///{(REPO_ROOT / 'skyfence.db').as_posix()}"

    # Cyberwave Digital Twin Integration (fail-closed cost guard to playground)
    cyberwave_api_key: str = ""
    cyberwave_mode: str = "playground"
    cyberwave_asset_key: str = "dji/mini-4-pro"
    cyberwave_environment_id: str = ""
    cyberwave_twin_name: str = "skyfence-rogue-01"
    cyberwave_sync_hz: float = Field(default=2.0, ge=0.2, le=10.0)
    cyberwave_enabled: bool = True

    # Adaption & Classifier Artifact
    adaption_api_key: str = ""
    model_artifact_path: str = str(REPO_ROOT / "models" / "risk_classifier.joblib")
    model_eval_report_path: str = str(
        REPO_ROOT / "data" / "processed" / "model_evaluation.json"
    )

    # Prune AI Governance
    prune_api_key: str = ""
    prune_base_url: str = "https://api.withprune.com"
    prune_provider: str = "gemini"
    prune_model: str = "gemini-3.5-flash-lite"
    prune_llm_api_key: str = ""

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
