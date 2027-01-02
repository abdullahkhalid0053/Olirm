"""Closed enums, allowlist specs, and typed data models for Olirm Control (Stage 1)."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any


# Stage 1 strict allowlist: ONLY these ordinary apps are allowed by default.
# Adding any other app requires explicit user approval.
DEFAULT_ALLOWED_APPS: tuple[str, ...] = ("notepad", "calculator", "paint")


@dataclass(frozen=True)
class AllowedAppSpec:
    """Exact launch command & process/window signature for an allowlisted app."""

    key: str
    display_name: str
    launch_exe: str
    process_names: frozenset[str]
    title_keywords: tuple[str, ...] = ()


ALLOWED_APP_SPECS: dict[str, AllowedAppSpec] = {
    "notepad": AllowedAppSpec(
        key="notepad",
        display_name="Notepad",
        launch_exe="notepad.exe",
        process_names=frozenset({"notepad", "notepad.exe"}),
    ),
    "calculator": AllowedAppSpec(
        key="calculator",
        display_name="Calculator",
        launch_exe="calc.exe",
        process_names=frozenset(
            {"calculatorapp", "calculatorapp.exe", "calculator", "calculator.exe", "applicationframehost", "applicationframehost.exe"}
        ),
        title_keywords=("calculator",),
    ),
    "paint": AllowedAppSpec(
        key="paint",
        display_name="Paint",
        launch_exe="mspaint.exe",
        process_names=frozenset({"mspaint", "mspaint.exe"}),
    ),
}

# Constraints reserved for later stages (recorded here so policy stays consistent):
# - Stage 2 (files): approved folders only, delete to Recycle Bin, never create/run scripts or programs.
# - Stage 3 (browser): isolated profile over a private pipe (no open debugging port).
DISALLOWED_FILE_EXTENSIONS: frozenset[str] = frozenset(
    {".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".js", ".jse", ".wsf", ".wsh", ".exe", ".msi", ".scr", ".com", ".reg", ".py", ".sh"}
)


class AllowedAction(str, Enum):
    """Closed allowlist of actions permitted in Olirm Control (Stage 1)."""

    LIST_WINDOWS = "list_windows"
    OPEN_APP = "open_app"
    FOCUS_APP = "focus_app"
    OBSERVE_UIA = "observe_uia"
    OBSERVE_SCREENSHOT_FALLBACK = "observe_screenshot_fallback"
    CLICK_CONTROL = "click_control"
    TYPE_TEXT = "type_text"
    PRESS_SHORTCUT = "press_shortcut"
    SCROLL = "scroll"
    WAIT = "wait"
    HANDOFF_USER = "handoff_user"
    ASK_USER = "ask_user"
    CANNOT_DO = "cannot_do"
    FINISH = "finish"


class WindowContextKind(str, Enum):
    """Classified foreground window context for structural policy decisions."""

    NOTEPAD_EDITOR = "notepad_editor"
    NOTEPAD_FIND_REPLACE = "notepad_find_replace"
    NOTEPAD_SAVE_DIALOG = "notepad_save_dialog"
    NOTEPAD_CONFIRM_DIALOG = "notepad_confirm_dialog"
    NOTEPAD_UNKNOWN_DIALOG = "notepad_unknown_dialog"
    ALLOWED_APP_WINDOW = "allowed_app_window"
    UNCLEAR_LOGIN_OR_PAYMENT = "unclear_login_or_payment"
    BLOCKED_APP_OR_WINDOW = "blocked_app_or_window"
    FOREIGN_OR_UNKNOWN = "foreign_or_unknown"


class PolicyOutcome(str, Enum):
    """Deterministic decision returned by ControlPolicy."""

    ALLOW = "allow"
    ASK_USER = "ask_user"
    HANDOFF_USER = "handoff_user"
    BLOCK = "block"


class ControlState(str, Enum):
    """State machine phases for an Olirm Control session."""

    IDLE = "IDLE"
    OBSERVING = "OBSERVING"
    PLANNING = "PLANNING"
    WAITING_CONFIRMATION = "WAITING_CONFIRMATION"
    HANDOFF_USER = "HANDOFF_USER"
    ACTING = "ACTING"
    VERIFYING = "VERIFYING"
    PAUSED = "PAUSED"
    COMPLETED = "COMPLETED"
    STOPPED = "STOPPED"
    ERROR = "ERROR"


@dataclass(frozen=True)
class ControlConfig:
    """Bounded safety limits and allowlist for a single Olirm Control session."""

    allowed_apps: tuple[str, ...] = DEFAULT_ALLOWED_APPS
    stop_hotkey: str = "ctrl+shift+x"
    max_steps: int = 12
    timeout_seconds: float = 90.0
    confirm_timeout_seconds: float = 45.0
    focus_poll_interval_seconds: float = 0.15
    type_chunk_size: int = 8
    type_chunk_delay_seconds: float = 0.02
    save_dir: Path = field(default_factory=lambda: Path("data") / "olirm_control_workspace")
    logs_dir: Path = field(default_factory=lambda: Path("logs") / "olirm_control")

    def normalized(self) -> "ControlConfig":
        norm_apps = tuple(
            dict.fromkeys(
                a.strip().lower()
                for a in (self.allowed_apps or DEFAULT_ALLOWED_APPS)
                if a and a.strip()
            )
        )
        return ControlConfig(
            allowed_apps=norm_apps or DEFAULT_ALLOWED_APPS,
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
    """Snapshot of the active allowlisted window (UIA-first, screenshot fallback only)."""

    hwnd: int = 0
    pid: int = 0
    app_key: str = ""
    process_name: str = ""
    process_exe_path: str = ""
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
    """Outcome of ControlPolicy.evaluate()."""

    outcome: PolicyOutcome
    reason: str
    category: str = "policy"
    safe_save_path: str = ""
    resolved_app_path: str = ""


@dataclass(frozen=True)
class GeminiPayloadDisclosure:
    """Exact metadata shown on the overlay before every Gemini call (never leaks raw screen text)."""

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
    """Single step shown in the Olirm Control overlay feed."""

    step_no: int
    action: str
    label: str
    status: str  # "running" | "ok" | "waiting" | "handoff" | "blocked" | "stopped" | "error"
    observation_mode: str = "uia"
    detail: str = ""
    highlight_rect: tuple[int, int, int, int] | None = None


@dataclass(frozen=True)
class ControlSnapshot:
    """Immutable UI snapshot pushed from ControlSessionManager to the overlay."""

    state: ControlState
    session_id: str = ""
    target_app: str = "Notepad / Calculator / Paint"
    active_app_key: str = ""
    goal: str = ""
    redirects: tuple[str, ...] = ()
    step_count: int = 0
    max_steps: int = 12
    elapsed_seconds: float = 0.0
    timeout_seconds: float = 90.0
    gemini_wait_seconds: float = 0.0
    observation_mode: str = "uia"
    status_detail: str = "Ready"
    stop_reason: str = ""
    last_disclosure: GeminiPayloadDisclosure | None = None
    pending_confirm_reason: str = ""
    pending_confirm_action: str = ""
    handoff_reason: str = ""
    steps: tuple[StepRecord, ...] = ()
    highlight_rect: tuple[int, int, int, int] | None = None
    highlight_label: str = ""
    log_entries: tuple[dict[str, Any], ...] = ()
