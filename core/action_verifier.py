"""Structured action verification helpers for Olirm desktop tools."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

_FAILURE_PREFIXES = (
    "error",
    "failed",
    "unable to",
    "permission denied",
    "cancelled",
    "blocked",
    "please provide",
    "not found",
)


def verify_file_exists(path: str | Path, *, min_bytes: int = 0) -> dict[str, Any]:
    """Verify that a file exists on disk and meets an optional minimum byte size."""
    p = Path(path)
    if not p.exists():
        return {"ok": False, "verified": False, "action": "file_exists", "detail": f"File not found: {p}"}
    if not p.is_file():
        return {"ok": False, "verified": False, "action": "file_exists", "detail": f"Path is not a file: {p}"}
    size = p.stat().st_size
    if size < min_bytes:
        return {
            "ok": False,
            "verified": False,
            "action": "file_exists",
            "detail": f"File size {size} is smaller than expected {min_bytes} bytes: {p}",
        }
    return {"ok": True, "verified": True, "action": "file_exists", "detail": f"Verified file ({size} bytes): {p}"}


def verify_directory_exists(path: str | Path) -> dict[str, Any]:
    """Verify that a directory exists on disk."""
    p = Path(path)
    if p.exists() and p.is_dir():
        return {"ok": True, "verified": True, "action": "directory_exists", "detail": f"Verified directory: {p}"}
    return {"ok": False, "verified": False, "action": "directory_exists", "detail": f"Directory not found: {p}"}


def verify_clipboard_contains(expected_text: str, actual_text: str) -> dict[str, Any]:
    """Verify clipboard readback matches expected text."""
    exp = str(expected_text or "")
    act = str(actual_text or "")
    if exp and exp in act:
        return {"ok": True, "verified": True, "action": "clipboard_readback", "detail": "Clipboard readback matched."}
    return {
        "ok": True,
        "verified": False,
        "action": "clipboard_readback",
        "detail": "Clipboard readback did not match expected text.",
    }


def verify_tool_result(action: str, raw_output: Any) -> dict[str, Any]:
    """Normalize a tool output into a structured {ok, verified, action, detail} record."""
    act = str(action or "tool").strip()
    if isinstance(raw_output, dict):
        data = raw_output
        ok = bool(data.get("ok", True))
        verified = bool(data.get("verified", ok))
        detail = str(data.get("detail") or data.get("error") or data.get("unverified_reason") or "").strip()
        if not ok:
            verified = False
        return {"ok": ok, "verified": verified, "action": act, "detail": detail}

    text = str(raw_output or "").strip()
    if text.startswith("{") and text.endswith("}"):
        try:
            parsed = json.loads(text)
            if isinstance(parsed, dict) and ("ok" in parsed or "verified" in parsed):
                ok = bool(parsed.get("ok", True))
                verified = bool(parsed.get("verified", ok))
                if not ok:
                    verified = False
                detail = str(
                    parsed.get("detail")
                    or parsed.get("error")
                    or parsed.get("unverified_reason")
                    or ""
                ).strip()
                out = dict(parsed)
                out.update({"ok": ok, "verified": verified, "action": act})
                if detail and "detail" not in out:
                    out["detail"] = detail
                return out
        except Exception:
            pass

    low = text.lower()
    if not text:
        return {"ok": False, "verified": False, "action": act, "detail": "Empty tool output."}
    if any(low.startswith(pref) for pref in _FAILURE_PREFIXES):
        return {"ok": False, "verified": False, "action": act, "detail": text[:300]}
    return {"ok": True, "verified": True, "action": act, "detail": text[:300]}
