"""Configuration loader for backend defaults and shared schema paths."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent
CONFIG_DIR = BACKEND_DIR / "config"
APP_DEFAULTS_PATH = CONFIG_DIR / "app_defaults.json"
SHARED_SCHEMA_PATH = PROJECT_ROOT / "shared" / "telemetry.schema.json"


def load_json(path: Path) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def load_app_defaults() -> dict[str, Any]:
    return load_json(APP_DEFAULTS_PATH)
