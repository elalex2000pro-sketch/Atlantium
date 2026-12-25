"""Configuracion centralizada de la aplicacion (Pydantic Settings).

Todas las variables provienen del entorno (ver `.env.example`). Se validan al
arrancar, por lo que un `.env` incompleto falla rapido y claro.
"""
from __future__ import annotations

from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # --- General ---
    app_name: str = "Atlantium"
    environment: str = "development"
    debug: bool = False

    # --- Seguridad ---
    secret_key: str = Field(..., min_length=16)
    access_token_expire_minutes: int = 60 * 24 * 7  # 7 dias
    jwt_algorithm: str = "HS256"

    # --- Base de datos ---
    database_url: str = Field(...)
    database_url_sync: str = Field(...)

    # --- API ---
    backend_port: int = 8000
    cors_origins: str = "http://localhost:3000"

    # --- Worker ---
    enable_scheduler: bool = True
    sync_interval_minutes: int = 30

    # --- Moodle ---
    moodle_timeout_seconds: int = 20

    # --- Google Classroom ---
    google_client_id: str = ""
    google_client_secret: str = ""
    google_redirect_uri: str = "http://localhost:3000/settings"
    google_classroom_scopes: str = (
        "https://www.googleapis.com/auth/classroom.courses.readonly,"
        "https://www.googleapis.com/auth/classroom.coursework.me.readonly"
    )

    # --- Planificador ---
    safety_margin_hours: int = 24
    max_session_minutes: int = 90
    min_session_minutes: int = 30

    # --- Almacenamiento de archivos (local por defecto; S3 de Neon opcional) ---
    storage_backend: str = "local"  # local | s3
    files_dir: str = "/data/files"
    # Limites configurables de almacenamiento (100 MB/archivo, 200 MB/usuario, 4 GB/proyecto).
    max_upload_mb: int = Field(default=100, gt=0)
    storage_max_user_mb: int = Field(default=200, gt=0)
    storage_max_project_mb: int = Field(default=4096, gt=0)
    # Tamano de cada trozo de subida en MB. 25 MB funciona bien detras de
    # proxys inversos (Caddy, Render, Cloudflare) sin cortar peticiones.
    upload_chunk_mb: int = Field(default=25, gt=0)
    # Horas que se conserva una subida a medias antes de limpiarla.
    upload_session_ttl_hours: int = Field(default=48, gt=0)
    allowed_upload_extensions: str = (
        "pdf,epub,doc,docx,ppt,pptx,xls,xlsx,txt,md,csv,png,jpg,jpeg,gif"
    )

    # --- Neon Object Storage (S3 compatible via boto3) ---
    aws_endpoint_url_s3: str = ""
    aws_access_key_id: str = ""
    aws_secret_access_key: str = ""
    aws_region: str = ""
    s3_bucket: str = ""
    # Tamano maximo por archivo en modo S3 (independiente de MAX_UPLOAD_MB heredado para modo local).
    s3_max_upload_mb: int = Field(default=100, gt=0)
    # Tamano de parte para streaming multipart interno (>= 5 MB segun especificacion S3).
    s3_multipart_part_mb: int = Field(default=8, ge=5)
    s3_connect_timeout_seconds: int = Field(default=10, gt=0)
    s3_read_timeout_seconds: int = Field(default=60, gt=0)
    s3_max_pool_connections: int = Field(default=20, gt=0)
    s3_presign_ttl_seconds: int = Field(default=300, gt=0)

    # --- Biblioteca de libros completos ---
    # Limite del archivo original que se procesa como libro (los libros normales
    # ocupan pocos MB). El texto extraido se guarda completo en la base de datos.
    max_book_mb: int = 512
    # Topes de seguridad para no agotar la memoria del servidor con un archivo
    # patologico. Un libro de 1.000 paginas suele rondar 3-6 millones de letras.
    book_max_chars: int = 20_000_000
    book_max_sections: int = 2000

    # --- Tiempo real (WebSocket) ---
    realtime_enabled: bool = True

    # --- Administración y Google Sheets (opcional) ---
    admin_emails: str = ""
    admin_require_2fa: bool = False
    admin_telemetry_retention_days: int = Field(default=90, gt=0)
    admin_audit_retention_days: int = Field(default=365, gt=0)
    google_sheets_spreadsheet_id: str = ""
    google_sheets_credentials_json: str = ""
    google_sheets_feedback_tab: str = "Feedback de usuarios"
    google_sheets_state_tab: str = "Feedback estado"
    google_sheets_sync_interval_minutes: int = Field(default=5, gt=0)

    # --- CORS ---
    # Regex de origenes permitidos (util para LAN y tuneles). Ej: ^https?://.*$
    cors_origin_regex: str = ""

    @field_validator("environment")
    @classmethod
    def _validate_env(cls, v: str) -> str:
        allowed = {"development", "staging", "production", "test"}
        if v not in allowed:
            raise ValueError(f"environment debe ser uno de {allowed}")
        return v

    @field_validator("storage_backend")
    @classmethod
    def _validate_storage_backend(cls, v: str) -> str:
        v = (v or "local").strip().lower()
        if v not in {"local", "s3"}:
            raise ValueError("STORAGE_BACKEND debe ser 'local' o 's3'")
        return v

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def admin_emails_list(self) -> set[str]:
        return {e.strip().lower() for e in self.admin_emails.split(",") if e.strip()}

    @property
    def google_scopes_list(self) -> list[str]:
        return [s.strip() for s in self.google_classroom_scopes.split(",") if s.strip()]

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def allowed_extensions(self) -> set[str]:
        return {
            e.strip().lower().lstrip(".")
            for e in self.allowed_upload_extensions.split(",")
            if e.strip()
        }


@lru_cache
def get_settings() -> Settings:
    """Devuelve la instancia unica de Settings (cacheada)."""
    return Settings()  # type: ignore[call-arg]


settings = get_settings()
