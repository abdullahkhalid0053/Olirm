"""Strict redacted JSONL action log for Olirm Control (NO screen text, NO screenshots)."""

from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import re
import threading
import uuid
from typing import Any

from core.openultron_bridge import looks_secret

logger = logging.getLogger("nuvos.control.log")

ALLOWED_LOG_KEYS: frozenset[str] = frozenset(
    {
        "ts",
        "session_id",
        "step_no",
        "phase",
        "target_app",
        "window_context",
        "action",
        "observation_mode",
        "control_id",
        "control_type",
        "shortcut",
        "save_target_relpath",
        "typed_chars",
        "policy_outcome",
        "policy_reason",
        "policy_category",
        "user_confirmed",
        "gemini_model",
        "gemini_disclosure",
        "screenshot_sent_bytes",
        "screenshot_stored",
        "injection_warning",
        "result_ok",
        "error_code",
        "stop_reason",
        "focus_lost_proc",
        "focus_lost_class",
        "save_verified",
        "duration_ms",
        "observe_ms",
        "plan_ms",
        "exec_ms",
        "step_duration_ms",
    }
)

FORBIDDEN_LOG_KEYS: frozenset[str] = frozenset(
    {
        "screen_text",
        "document_text",
        "document_text_preview",
        "controls",
        "control_name",
        "window_title",
        "active_tab_title",
        "screenshot",
        "screenshot_bytes",
        "image_bytes",
        "base64",
        "data_url",
        "raw_observation",
        "text",
        "typed_text",
        "prompt",
    }
)

_DATA_URL_RE = re.compile(r"(?i)data:image/[a-z0-9.+-]+;base64,")
_PNG_SIG_RE = re.compile(r"iVBORw0KGgo[A-Za-z0-9+/=]{16,}")
_LONG_B64_RE = re.compile(r"[A-Za-z0-9+/]{120,}={0,2}")


def _sanitize_value(val: Any) -> Any:
    """Recursively ensure no bytes, screenshots, base64 payloads, or secrets enter logs."""
    if val is None or isinstance(val, (bool, int, float)):
        return val
    if isinstance(val, (bytes, bytearray, memoryview)):
        return f"<omitted-bytes:{len(val)}>"
    if isinstance(val, str):
        s = val.replace("\r", " ").replace("\n", " ").strip()
        if _DATA_URL_RE.search(s) or _PNG_SIG_RE.search(s) or _LONG_B64_RE.search(s):
            return "<omitted-image-or-binary>"
        if looks_secret(s):
            return "<redacted-secret>"
        return s[:300]
    if isinstance(val, (list, tuple)):
        return [_sanitize_value(x) for x in val[:20]]
    if isinstance(val, dict):
        clean: dict[str, Any] = {}
        for k, v in val.items():
            ks = str(k)
            if ks in FORBIDDEN_LOG_KEYS:
                continue
            clean[ks[:60]] = _sanitize_value(v)
        return clean
    return _sanitize_value(str(val))


class ControlActionLog:
    """Append-only JSONL action log with strict allowlist & zero screen-content guarantees."""

    def __init__(
        self,
        logs_dir: Path,
        session_id: str | None = None,
        max_memory_entries: int = 200,
    ) -> None:
        self.logs_dir = Path(logs_dir)
        self.session_id = (session_id or uuid.uuid4().hex[:12]).strip()
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        safe_sid = re.sub(r"[^a-zA-Z0-9_-]", "", self.session_id)[:24] or "session"
        self.file_path = self.logs_dir / f"session_{stamp}_{safe_sid}.jsonl"
        self._lock = threading.Lock()
        self._entries: deque[dict[str, Any]] = deque(maxlen=max(10, int(max_memory_entries)))

    def append(self, **raw_fields: Any) -> dict[str, Any]:
        """Filter strictly to ALLOWED_LOG_KEYS, sanitize values, and append one JSONL line."""
        entry: dict[str, Any] = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "session_id": self.session_id,
            "target_app": str(raw_fields.get("target_app") or "olirm_control")[:40],
        }
        for key, value in raw_fields.items():
            if key in FORBIDDEN_LOG_KEYS or key not in ALLOWED_LOG_KEYS:
                continue
            if value is None:
                continue
            entry[key] = _sanitize_value(value)

        # Guarantee screenshot_stored is always False whenever screenshots are referenced.
        if "screenshot_sent_bytes" in entry or "screenshot_stored" in entry:
            entry["screenshot_stored"] = False

        line = json.dumps(entry, ensure_ascii=False)
        with self._lock:
            self._entries.append(entry)
            try:
                self.logs_dir.mkdir(parents=True, exist_ok=True)
                with self.file_path.open("a", encoding="utf-8") as fh:
                    fh.write(line + "\n")
            except OSError as exc:
                logger.warning("Olirm Control action log write failed (code=%s)", type(exc).__name__)
        return entry

    def entries(self) -> list[dict[str, Any]]:
        with self._lock:
            return list(self._entries)
