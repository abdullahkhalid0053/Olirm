"""Closed enums and typed data models for Olirm Skydive v1."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any


class AllowedAction(str, Enum):
    """Closed allowlist of actions permitted in Skydive v1 (Notepad-only)."""

    FOCUS_APP = "focus_app"
    OBSERVE_UIA = "observe_uia"
    OBSERVE_SCREENSHOT_FALLBACK = "observe_screenshot_fallback"
    CLICK_CONTROL = "click_control"
    TYPE_TEXT = "type_text"
    PRESS_SHORTCUT = "press_shortcut"
    SCROLL = "scroll"
    WAIT = "wait"
    ASK_USER = "ask_user"
    FINISH = "finish"


class WindowContextKind(str, Enum):
    """Classified foreground window context for structural policy decisions."""

    NOTEPAD_EDITOR = "notepad_editor"
    NOTEPAD_FIND_REPLACE = "notepad_find_replace"
    NOTEPAD_SAVE_DIALOG = "notepad_save_dialog"
    NOTEPAD_CONFIRM_DIALOG = "notepad_confirm_dialog"
    NOTEPAD_UNKNOWN_DIALOG = "notepad_unknown_dialog"
    FOREIGN_OR_UNKNOWN = "foreign_or_unknown"


class PolicyOutcome(str, Enum):
    """Deterministic decision returned by SkydivePolicy."""

    ALLOW = "allow"
    ASK_USER = "ask_user"
    BLOCK = "block"


class SkydiveState(str, Enum):
    """State machine phases for a Skydive v1 session."""

    IDLE = "IDLE"
    OBSERVING = "OBSERVING"
    PLANNING = "PLANNING"
    WAITING_CONFIRMATION = "WAITING_CONFIRMATION"
    ACTING = "ACTING"
    VERIFYING = "VERIFYING"
    PAUSED = "PAUSED"
    COMPLETED = "COMPLETED"
    STOPPED = "STOPPED"
    ERROR = "ERROR"


@dataclass(frozen=True)
class SkydiveConfig:
    """Bounded safety limits for a single Skydive v1 session."""

    target_app: str = "notepad.exe"
    stop_hotkey: str = "ctrl+shift+x"
    max_steps: int = 12
    timeout_seconds: float = 90.0
    confirm_timeout_seconds: float = 45.0
    focus_poll_interval_seconds: float = 0.15
    type_chunk_size: int = 8
    type_chunk_delay_seconds: float = 0.02
    save_dir: Path = field(default_factory=lambda: Path("data") / "skydive_test_saves")
    logs_dir: Path = field(default_factory=lambda: Path("logs") / "skydive")

    def normalized(self) -> "SkydiveConfig":
        return SkydiveConfig(
            target_app="notepad.exe",
            stop_hotkey=(self.stop_hotkey or "ctrl+shift+x").strip().lower(),
            max_steps=max(1, min(25, int(self.max_steps))),
            timeout_seconds=max(5.0, min(300.0, float(self.timeout_seconds))),
            confirm_timeout_seconds=max(5.0, min(120.0, float(self.confirm_timeout_seconds))),
            focus_poll_interval_seconds=max(0.05, min(1.0, float(self.focus_poll_interval_seconds))),
            type_chunk_size=max(1, min(32, int(self.type_chunk_size))),
            type_chunk_delay_seconds=max(0.0, min(0.2, float(self.type_chunk_delay_seconds))),
            save_dir=Path(self.save_dir),
            logs_dir=Path(self.logs_dir),
        )


@dataclass(frozen=True)
class UIAElementInfo:
    """Single element captured via Windows UI Automation."""

    id: int
    name: str
    control_type: str
    automation_id: str = ""
    class_name: str = ""
    is_password: bool = False
    rect: tuple[int, int, int, int] = (0, 0, 0, 0)  # (left, top, right, bottom)

    @property
    def center(self) -> tuple[int, int]:
        l, t, r, b = self.rect
        return (int((l + r) / 2), int((t + b) / 2))

    @property
    def width(self) -> int:
        return max(0, int(self.rect[2] - self.rect[0]))

    @property
    def height(self) -> int:
        return max(0, int(self.rect[3] - self.rect[1]))


@dataclass
class ScreenObservation:
    """Snapshot of the locked Notepad window (UIA-first, screenshot fallback only)."""

    hwnd: int = 0
    pid: int = 0
    process_name: str = ""
    window_class: str = ""
    window_title: str = ""
    active_tab_title: str = ""
    active_tab_rid: str = ""
    window_context: WindowContextKind = WindowContextKind.FOREIGN_OR_UNKNOWN
    window_rect: tuple[int, int, int, int] = (0, 0, 0, 0)
    focused_element: UIAElementInfo | None = None
    controls: list[UIAElementInfo] = field(default_factory=list)
    document_text_preview: str = ""
    document_is_blank: bool = False
    screenshot_bytes: bytes | None = None
    observation_mode: str = "uia"  # "uia" | "screenshot_fallback"
    observed_at: float = 0.0
    error: str = ""


@dataclass(frozen=True)
class StepProposal:
    """Single proposed next action from the planner."""

    action: str
    params: dict[str, Any] = field(default_factory=dict)
    rationale: str = ""
    expected_outcome: str = ""
    needs_screenshot_fallback: bool = False


@dataclass(frozen=True)
class PolicyDecision:
    """Outcome of SkydivePolicy.evaluate()."""

    outcome: PolicyOutcome
    reason: str
    category: str = "policy"
    safe_save_path: str = ""


@dataclass(frozen=True)
class GeminiPayloadDisclosure:
    """Human-readable disclosure shown on the overlay BEFORE each Gemini call."""

    model: str
    observation_mode: str  # "uia" | "screenshot_fallback"
    screenshot_bytes_len: int
    included_fields: tuple[str, ...]
    excluded_fields: tuple[str, ...]
    controls_count: int
    draft_text_chars: int
    summary_text: str


@dataclass(frozen=True)
class StepRecord:
    """Step item rendered in the overlay timeline (no screen text, no screenshots)."""

    step_no: int
    action: str
    label: str
    status: str  # "running" | "ok" | "waiting" | "blocked" | "stopped" | "error"
    observation_mode: str = "uia"
    detail: str = ""
    highlight_rect: tuple[int, int, int, int] | None = None


@dataclass(frozen=True)
class SkydiveSnapshot:
    """Immutable UI snapshot pushed from SkydiveSessionManager to the overlay."""

    state: SkydiveState
    session_id: str = ""
    target_app: str = "Notepad (New Blank Tab)"
    goal: str = ""
    redirects: tuple[str, ...] = ()
    step_count: int = 0
    max_steps: int = 12
    elapsed_seconds: float = 0.0
    timeout_seconds: float = 90.0
    observation_mode: str = "uia"
    status_detail: str = "Ready"
    stop_reason: str = ""
    last_disclosure: GeminiPayloadDisclosure | None = None
    pending_confirm_reason: str = ""
    pending_confirm_action: str = ""
    steps: tuple[StepRecord, ...] = ()
    highlight_rect: tuple[int, int, int, int] | None = None
    highlight_label: str = ""
    log_entries: tuple[dict[str, Any], ...] = ()
