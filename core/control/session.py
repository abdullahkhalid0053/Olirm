"""Interruptible, redirectable Olirm Control session manager (Stage 1: Notepad, Calculator, Paint)."""

from __future__ import annotations

import ast
import asyncio
from decimal import Decimal, InvalidOperation
import logging
from pathlib import Path, PureWindowsPath
import re
import threading
import time
from typing import Any, Callable, Iterable
import uuid

from core.control.action_log import ControlActionLog
from core.control.models import (
    ALLOWED_APP_SPECS,
    AllowedAction,
    AllowedAppSpec,
    ControlConfig,
    ControlSnapshot,
    ControlState,
    GeminiPayloadDisclosure,
    PolicyOutcome,
    ScreenObservation,
    StepProposal,
    StepRecord,
    WindowContextKind,
)
from core.control.planner import ControlPlanner, _is_transient_gemini_server_error
from core.control.policy import (
    ControlPolicy,
    is_blocked_app_or_window,
    is_trusted_app_exe_path,
    normalize_app_key,
    normalize_shortcut,
    unsaved_tab_title_from_text,
)
from core.control.uia_backend import ControlBackend, WindowsControlBackend, normalize_line_endings

logger = logging.getLogger("nuvos.control.session")

_ARITH_EXPR_RE = re.compile(
    r"(?<![A-Za-z0-9_.])"
    r"(\d+(?:\.\d+)?(?:\s*(?:[+\-*/×÷]|\s[xX]\s)\s*\d+(?:\.\d+)?)+)"
    r"(?![A-Za-z0-9_.])"
)
_CALC_DISPLAY_RE = re.compile(r"(?i)display\s+is\s+([−\-]?\s*[\d,]+(?:\.\d+)?)")
_CALC_NUM_ONLY_RE = re.compile(r"^\s*([−\-]?[\d,]+(?:\.\d+)?)\s*$")
_ARITH_TOLERANCE = Decimal("1e-6")


def _eval_arithmetic_ast(node: ast.AST) -> Decimal | None:
    if isinstance(node, ast.Expression):
        return _eval_arithmetic_ast(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
        return Decimal(str(node.value))
    if isinstance(node, ast.UnaryOp):
        val = _eval_arithmetic_ast(node.operand)
        if val is None:
            return None
        if isinstance(node.op, ast.UAdd):
            return val
        if isinstance(node.op, ast.USub):
            return -val
        return None
    if isinstance(node, ast.BinOp):
        left = _eval_arithmetic_ast(node.left)
        right = _eval_arithmetic_ast(node.right)
        if left is None or right is None:
            return None
        if isinstance(node.op, ast.Add):
            return left + right
        if isinstance(node.op, ast.Sub):
            return left - right
        if isinstance(node.op, ast.Mult):
            return left * right
        if isinstance(node.op, ast.Div):
            if right == 0:
                return None
            return left / right
        return None
    return None


def extract_goal_arithmetic(goal: str, redirects: Iterable[str] = ()) -> tuple[str, Decimal] | None:
    """Extract and safely evaluate a simple arithmetic expression from trusted user goal/redirects."""
    # Prefer the latest redirect if it introduces an arithmetic expression.
    sources = list(reversed([str(r) for r in redirects if r])) + [str(goal or "")]
    for src in sources:
        # Ignore anything after '=' inside phrases like "12 + 30 = 42" when extracting the expression.
        # Match regex only on the expression part (regex stops before '=' automatically).
        for m in _ARITH_EXPR_RE.finditer(src):
            raw = m.group(1).strip()
            # Reject date-like patterns such as 2027-01-02 (two hyphens with 4-digit year).
            if re.fullmatch(r"\d{4}-\d{1,2}-\d{1,2}", raw):
                continue
            normalized = (
                raw.replace("×", "*")
                .replace("÷", "/")
                .replace("−", "-")
            )
            normalized = re.sub(r"(?<=\d)\s*[xX]\s*(?=\d)", " * ", normalized)
            normalized = re.sub(r"\s+", " ", normalized).strip()
            try:
                tree = ast.parse(normalized, mode="eval")
            except SyntaxError:
                continue
            val = _eval_arithmetic_ast(tree)
            if val is not None:
                return (re.sub(r"\s+", " ", raw).strip(), val)
    return None


def parse_calculator_display(preview: str) -> Decimal | None:
    """Parse numeric result strictly from Calculator's 'Display is ...' preview (ignores '| Expression is ...')."""
    head = str(preview or "").split("|", 1)[0].strip()
    if not head:
        return None
    m = _CALC_DISPLAY_RE.search(head)
    raw_num = m.group(1) if m else ""
    if not raw_num:
        m2 = _CALC_NUM_ONLY_RE.match(head)
        raw_num = m2.group(1) if m2 else ""
    if not raw_num:
        return None
    cleaned = raw_num.replace("−", "-").replace(",", "").replace(" ", "").strip()
    try:
        return Decimal(cleaned)
    except InvalidOperation:
        return None


def _decimals_match(actual: Decimal, expected: Decimal) -> bool:
    return abs(actual - expected) <= _ARITH_TOLERANCE


def _fmt_decimal(d: Decimal) -> str:
    norm = d.normalize()
    text = format(norm, "f")
    return "0" if text in {"-0", "-0.0"} else text


class ControlSessionManager:
    """Runs a bounded, interruptible, redirectable Olirm Control task across allowlisted Windows apps."""

    def __init__(
        self,
        *,
        backend: ControlBackend,
        planner: ControlPlanner,
        config: ControlConfig | None = None,
        policy: ControlPolicy | None = None,
        on_snapshot: Callable[[ControlSnapshot], None] | None = None,
        on_confirm_voice: Callable[[str, threading.Event], bool | None] | None = None,
    ) -> None:
        self.backend = backend
        self.planner = planner
        self.config = (config or ControlConfig()).normalized()
        self.policy = policy or ControlPolicy()
        self._on_snapshot = on_snapshot
        self._on_confirm_voice = on_confirm_voice

        self._lock = threading.Lock()
        self._overlay_hwnds: set[int] = set()
        self._state = ControlState.IDLE
        self._session_id = ""
        self._goal = ""
        self._redirects: list[str] = []
        self._step_count = 0
        self._started_monotonic = 0.0
        self._stop_reason = ""
        self._status_detail = "Ready — describe a task (Notepad, Calculator, or Paint)"
        self._observation_mode = "uia"
        self._last_disclosure: GeminiPayloadDisclosure | None = None
        self._pending_confirm_reason = ""
        self._pending_confirm_action = ""
        self._handoff_reason = ""
        self._steps: list[StepRecord] = []
        self._highlight_rect: tuple[int, int, int, int] | None = None
        self._highlight_label = ""

        self._active_app_key = "notepad"
        self._session_approved_apps: dict[str, AllowedAppSpec] = {}
        self._locked_pid: int | None = None
        self._locked_hwnd: int | None = None
        self._locked_tab_name = ""
        self._locked_tab_rid = ""
        self._allowed_saved_basenames: set[str] = set()
        self._allowed_unsaved_labels: set[str] = set()
        self._last_shortcut = ""
        self._verified_save_path: Path | None = None
        self._consecutive_switch_failures: dict[str, int] = {}
        self._gemini_wait_seconds: float = 0.0
        self._planning_started_monotonic: float = 0.0

        self._stop_event = threading.Event()
        self._pause_event = threading.Event()
        self._redirect_event = threading.Event()
        self._confirm_event = threading.Event()
        self._confirm_value: bool | None = None

        self._action_log: ControlActionLog | None = None
        self._worker_thread: threading.Thread | None = None
        self._watchdog_thread: threading.Thread | None = None

    @property
    def is_running(self) -> bool:
        with self._lock:
            return self._state in {
                ControlState.OBSERVING,
                ControlState.PLANNING,
                ControlState.WAITING_CONFIRMATION,
                ControlState.HANDOFF_USER,
                ControlState.ACTING,
                ControlState.VERIFYING,
                ControlState.PAUSED,
            }

    @property
    def is_paused(self) -> bool:
        return self._pause_event.is_set()

    @property
    def action_log_path(self) -> Path | None:
        return self._action_log.file_path if self._action_log is not None else None

    def set_snapshot_callback(self, cb: Callable[[ControlSnapshot], None] | None) -> None:
        self._on_snapshot = cb

    def register_overlay_hwnd(self, hwnd: int) -> None:
        h = int(hwnd or 0)
        if h:
            with self._lock:
                self._overlay_hwnds.add(h)

    def unregister_overlay_hwnd(self, hwnd: int) -> None:
        h = int(hwnd or 0)
        if h:
            with self._lock:
                self._overlay_hwnds.discard(h)

    def _effective_allowed_apps(self) -> tuple[str, ...]:
        return tuple(dict.fromkeys((*self.config.allowed_apps, *self._session_approved_apps.keys())))

    def _active_target_label(self) -> str:
        spec = ALLOWED_APP_SPECS.get(self._active_app_key) or self._session_approved_apps.get(self._active_app_key)
        return spec.display_name if spec else (self._active_app_key or "Olirm Control")

    def _active_allowed_procs(self) -> frozenset[str]:
        spec = ALLOWED_APP_SPECS.get(self._active_app_key) or self._session_approved_apps.get(self._active_app_key)
        return spec.process_names if spec else frozenset({"notepad", "notepad.exe"})

    def snapshot(self) -> ControlSnapshot:
        with self._lock:
            elapsed = (
                max(0.0, time.monotonic() - self._started_monotonic)
                if self._started_monotonic > 0
                else 0.0
            )
            gemini_wait = self._gemini_wait_seconds + (
                max(0.0, time.monotonic() - self._planning_started_monotonic)
                if self._planning_started_monotonic > 0
                else 0.0
            )
            entries = tuple(self._action_log.entries()) if self._action_log is not None else ()
            return ControlSnapshot(
                state=self._state,
                session_id=self._session_id,
                target_app=self._active_target_label(),
                active_app_key=self._active_app_key,
                goal=self._goal,
                redirects=tuple(self._redirects),
                step_count=self._step_count,
                max_steps=self.config.max_steps,
                elapsed_seconds=elapsed,
                timeout_seconds=self.config.timeout_seconds,
                gemini_wait_seconds=gemini_wait,
                observation_mode=self._observation_mode,
                status_detail=self._status_detail,
                stop_reason=self._stop_reason,
                last_disclosure=self._last_disclosure,
                pending_confirm_reason=self._pending_confirm_reason,
                pending_confirm_action=self._pending_confirm_action,
                handoff_reason=self._handoff_reason,
                steps=tuple(self._steps[-30:]),
                highlight_rect=self._highlight_rect,
                highlight_label=self._highlight_label,
                log_entries=entries[-50:],
            )

    def _emit_snapshot(self) -> None:
        cb = self._on_snapshot
        if cb is None:
            return
        try:
            cb(self.snapshot())
        except Exception as exc:
            logger.debug("Olirm Control snapshot callback error (%s)", type(exc).__name__)

    def _set_state(
        self,
        state: ControlState,
        detail: str = "",
        *,
        highlight_rect: tuple[int, int, int, int] | None = None,
        highlight_label: str = "",
        clear_highlight: bool = False,
    ) -> None:
        with self._lock:
            if self._stop_event.is_set() and state not in {
                ControlState.STOPPED,
                ControlState.ERROR,
                ControlState.COMPLETED,
            }:
                return
            self._state = state
            if detail:
                self._status_detail = detail
            if clear_highlight:
                self._highlight_rect = None
                self._highlight_label = ""
            elif highlight_rect is not None:
                self._highlight_rect = highlight_rect
                self._highlight_label = highlight_label
        self._emit_snapshot()

    def _record_step(
        self,
        *,
        step_no: int,
        action: str,
        label: str,
        status: str,
        observation_mode: str = "uia",
        detail: str = "",
        highlight_rect: tuple[int, int, int, int] | None = None,
    ) -> None:
        rec = StepRecord(
            step_no=step_no,
            action=action,
            label=label,
            status=status,
            observation_mode=observation_mode,
            detail=detail,
            highlight_rect=highlight_rect,
        )
        with self._lock:
            for i in range(len(self._steps) - 1, -1, -1):
                if self._steps[i].step_no == step_no and self._steps[i].action == action:
                    self._steps[i] = rec
                    break
            else:
                self._steps.append(rec)
        self._emit_snapshot()

    @staticmethod
    def _infer_initial_app(goal: str, allowed_apps: tuple[str, ...]) -> str:
        low = (goal or "").lower()
        if ("calculator" in low or re.search(r"\bcalc\b", low)) and "calculator" in allowed_apps:
            return "calculator"
        if ("paint" in low or "mspaint" in low) and "paint" in allowed_apps:
            return "paint"
        if "notepad" in allowed_apps:
            return "notepad"
        return allowed_apps[0] if allowed_apps else "notepad"

    def start(self, goal: str, *, initial_app: str = "", blocking: bool = False) -> bool:
        """Start a new Olirm Control task inside an allowlisted app."""
        clean_goal = (goal or "").strip()
        if not clean_goal:
            return False
        if self.is_running:
            self.stop(reason="superseded")
            if self._worker_thread is not None and self._worker_thread.is_alive():
                self._worker_thread.join(timeout=1.5)

        chosen_app = normalize_app_key(initial_app) if initial_app else self._infer_initial_app(clean_goal, self.config.allowed_apps)
        sid = uuid.uuid4().hex[:12]
        self._action_log = ControlActionLog(self.config.logs_dir, session_id=sid)
        self._stop_event.clear()
        self._pause_event.clear()
        self._redirect_event.clear()
        self._confirm_event.clear()
        self._confirm_value = None

        with self._lock:
            self._session_id = sid
            self._goal = clean_goal
            self._redirects = []
            self._step_count = 0
            self._started_monotonic = time.monotonic()
            self._stop_reason = ""
            self._active_app_key = chosen_app
            self._session_approved_apps.clear()
            self._status_detail = f"Opening {chosen_app}..."
            self._observation_mode = "uia"
            self._last_disclosure = None
            self._pending_confirm_reason = ""
            self._pending_confirm_action = ""
            self._handoff_reason = ""
            self._verified_save_path = None
            self._steps = []
            self._highlight_rect = None
            self._highlight_label = ""
            self._locked_pid = None
            self._locked_hwnd = None
            self._locked_tab_name = ""
            self._locked_tab_rid = ""
            self._allowed_saved_basenames = set()
            self._allowed_unsaved_labels = set()
            self._last_shortcut = ""
            self._verified_save_path = None
            self._consecutive_switch_failures.clear()
            self._gemini_wait_seconds = 0.0
            self._planning_started_monotonic = 0.0
            self._state = ControlState.OBSERVING

        self._action_log.append(
            step_no=0,
            phase="start",
            target_app=chosen_app,
            action="open_app",
            policy_outcome="allow",
            policy_reason="session_started",
        )
        self._emit_snapshot()

        if blocking:
            self._run_session()
            return True

        self._worker_thread = threading.Thread(
            target=self._run_session,
            name="olirm-control-worker",
            daemon=True,
        )
        self._worker_thread.start()
        return True

    def stop(self, reason: str = "user_stopped") -> None:
        """Immediately halt the active Olirm Control session (safe from hotkey or UI thread)."""
        clean_reason = (reason or "user_stopped").strip()
        self._stop_event.set()
        self._pause_event.clear()
        self._confirm_value = False
        self._confirm_event.set()
        with self._lock:
            if not self._stop_reason:
                self._stop_reason = clean_reason
            was_running = self._state in {
                ControlState.OBSERVING,
                ControlState.PLANNING,
                ControlState.WAITING_CONFIRMATION,
                ControlState.HANDOFF_USER,
                ControlState.ACTING,
                ControlState.VERIFYING,
                ControlState.PAUSED,
            }
            if was_running:
                self._state = ControlState.STOPPED
                self._status_detail = f"Stopped ({clean_reason})"
                self._pending_confirm_reason = ""
                self._pending_confirm_action = ""
                self._handoff_reason = ""
                self._highlight_rect = None
                self._highlight_label = ""
            # Session-approved unlisted apps ALWAYS expire immediately when the session stops.
            self._session_approved_apps.clear()
            self._consecutive_switch_failures.clear()
            if self._planning_started_monotonic > 0:
                self._gemini_wait_seconds += max(0.0, time.monotonic() - self._planning_started_monotonic)
                self._planning_started_monotonic = 0.0
        if was_running and self._action_log is not None:
            self._action_log.append(
                step_no=self._step_count,
                phase="stop",
                target_app=self._active_app_key,
                stop_reason=clean_reason,
                result_ok=False,
            )
        self._emit_snapshot()

    def pause(self) -> None:
        if not self.is_running:
            return
        self._pause_event.set()
        self._set_state(ControlState.PAUSED, "Paused — click Resume or send a Redirect", clear_highlight=True)
        if self._action_log is not None:
            self._action_log.append(step_no=self._step_count, phase="pause", target_app=self._active_app_key)

    def resume(self) -> None:
        if not self._pause_event.is_set():
            return
        self._pause_event.clear()
        with self._lock:
            self._handoff_reason = ""
        self._set_state(ControlState.OBSERVING, "Resuming...")
        if self._action_log is not None:
            self._action_log.append(step_no=self._step_count, phase="resume", target_app=self._active_app_key)

    def redirect(self, instruction: str) -> bool:
        """Interrupt active step/wait and redirect the session with a trusted new user instruction."""
        clean = (instruction or "").strip()
        if not clean or not self.is_running:
            return False
        with self._lock:
            self._redirects.append(clean)
            self._pending_confirm_reason = ""
            self._pending_confirm_action = ""
            self._handoff_reason = ""
            self._verified_save_path = None
            self._consecutive_switch_failures.clear()
        self._redirect_event.set()
        self._pause_event.clear()
        self._confirm_value = False
        self._confirm_event.set()
        if self._action_log is not None:
            self._action_log.append(
                step_no=self._step_count,
                phase="redirect",
                target_app=self._active_app_key,
                typed_chars=len(clean),
                policy_outcome="allow",
                policy_reason="user_redirect_received",
            )
        self._set_state(ControlState.OBSERVING, "Redirect received — re-observing...", clear_highlight=True)
        return True

    def resolve_confirmation(self, approved: bool) -> None:
        self._confirm_value = bool(approved)
        self._confirm_event.set()

    def _check_limits(self) -> str | None:
        if self._stop_event.is_set():
            return self._stop_reason or "user_stopped"
        if self._started_monotonic > 0:
            if (time.monotonic() - self._started_monotonic) >= self.config.timeout_seconds:
                return "time_limit_reached"
        if self._step_count >= self.config.max_steps:
            return "step_limit_reached"
        return None

    def _start_focus_watchdog(self) -> None:
        if self._watchdog_thread is not None and self._watchdog_thread.is_alive():
            return

        def _watch() -> None:
            while not self._stop_event.is_set():
                if not self.is_running:
                    return
                with self._lock:
                    locked_pid = self._locked_pid
                    active_app_key = self._active_app_key
                    allowed_procs = self._active_allowed_procs()
                    session_approved = dict(self._session_approved_apps)
                    overlays = set(self._overlay_hwnds)
                    state = self._state
                if locked_pid and state not in {
                    ControlState.IDLE,
                    ControlState.COMPLETED,
                    ControlState.STOPPED,
                    ControlState.ERROR,
                    ControlState.HANDOFF_USER,
                }:
                    fg = self.backend.get_foreground_info()
                    if fg.hwnd and fg.hwnd not in overlays:
                        proc_ok = fg.process_name.lower() in allowed_procs
                        exe_path = str(getattr(fg, "exe_path", "") or "")
                        check_exe = bool(exe_path) or isinstance(self.backend, WindowsControlBackend)
                        exe_ok = (
                            is_trusted_app_exe_path(active_app_key, exe_path, session_approved)
                            if check_exe
                            else True
                        )
                        if not proc_ok or not exe_ok or fg.pid != locked_pid:
                            exe_parent = str(Path(exe_path).parent) if exe_path else "(empty)"
                            logger.warning(
                                "Olirm Control focus-loss watchdog triggered stop "
                                "(proc=%s pid=%d expected_pid=%d class=%s proc_ok=%s exe_ok=%s exe_dir=%s)",
                                fg.process_name,
                                fg.pid,
                                locked_pid,
                                fg.window_class,
                                proc_ok,
                                exe_ok,
                                exe_parent,
                            )
                            if self._action_log is not None:
                                self._action_log.append(
                                    step_no=self._step_count,
                                    phase="watchdog_focus_lost",
                                    target_app=active_app_key,
                                    focus_lost_proc=Path(exe_path).name if exe_path else fg.process_name,
                                    focus_lost_class=fg.window_class,
                                    stop_reason="focus_lost",
                                    result_ok=False,
                                )
                            self.stop(reason="focus_lost")
                            return
                self._stop_event.wait(self.config.focus_poll_interval_seconds)

        self._watchdog_thread = threading.Thread(
            target=_watch,
            name="olirm-control-focus-watch",
            daemon=True,
        )
        self._watchdog_thread.start()

    def _wait_if_paused(self) -> bool:
        while self._pause_event.is_set() and not self._stop_event.is_set():
            if self._redirect_event.is_set():
                self._pause_event.clear()
                break
            limit = self._check_limits()
            if limit:
                self.stop(reason=limit)
                return False
            self._stop_event.wait(0.1)
        return not self._stop_event.is_set()

    def _await_confirmation(self, action: str, reason: str) -> bool:
        self._confirm_event.clear()
        self._confirm_value = None
        with self._lock:
            self._pending_confirm_reason = reason
            self._pending_confirm_action = action
        self._set_state(ControlState.WAITING_CONFIRMATION, f"Confirm: {reason}")

        voice_cancel = threading.Event()
        if self._on_confirm_voice is not None:
            def _ask_voice() -> None:
                ans = self._on_confirm_voice(reason, voice_cancel)
                if ans is not None and not self._confirm_event.is_set():
                    self._confirm_value = bool(ans)
                    self._confirm_event.set()

            threading.Thread(target=_ask_voice, name="olirm-control-voice-confirm", daemon=True).start()

        deadline = time.monotonic() + self.config.confirm_timeout_seconds
        try:
            while not self._confirm_event.is_set():
                if self._stop_event.is_set() or self._redirect_event.is_set():
                    return False
                limit = self._check_limits()
                if limit:
                    self.stop(reason=limit)
                    return False
                if time.monotonic() >= deadline:
                    return False
                self._confirm_event.wait(0.1)
            return bool(self._confirm_value is True)
        finally:
            voice_cancel.set()
            with self._lock:
                self._pending_confirm_reason = ""
                self._pending_confirm_action = ""

    def _on_disclosure(self, disclosure: GeminiPayloadDisclosure) -> None:
        with self._lock:
            self._last_disclosure = disclosure
            self._observation_mode = disclosure.observation_mode
        self._emit_snapshot()

    def _run_session(self) -> None:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        try:
            loop.run_until_complete(self._session_loop())
        except Exception as exc:
            if not self._stop_event.is_set():
                if _is_transient_gemini_server_error(exc):
                    logger.warning("Olirm Control stopped cleanly: Gemini busy (%s)", type(exc).__name__)
                    self.stop(reason="gemini_busy")
                    self._set_state(
                        ControlState.STOPPED,
                        "Gemini is busy, please try again in a minute.",
                        clear_highlight=True,
                    )
                    return
                logger.warning("Olirm Control session error (%s)", type(exc).__name__)
                if self._action_log is not None:
                    self._action_log.append(
                        step_no=self._step_count,
                        phase="error",
                        target_app=self._active_app_key,
                        error_code=type(exc).__name__,
                        result_ok=False,
                    )
                self._set_state(
                    ControlState.ERROR,
                    f"Stopped due to error: {type(exc).__name__}",
                    clear_highlight=True,
                )
        finally:
            self._stop_event.set()
            with self._lock:
                self._session_approved_apps.clear()
            try:
                loop.close()
            except Exception:
                pass

    def _open_and_lock_app(self, app_key: str) -> tuple[bool, str]:
        """Open/focus an allowlisted app (or current-session approved app) and update lock state atomically."""
        if app_key not in self._effective_allowed_apps():
            return (False, f"'{app_key}' is not in the approved apps list.")
        # Temporarily clear locked_pid so watchdog does not kill us during an approved switch;
        # restore prev_pid if the switch fails so a failed switch never blinds the watchdog.
        with self._lock:
            prev_pid = self._locked_pid
            self._locked_pid = None
        if app_key in self._session_approved_apps:
            ok, hwnd, pid, label, err = self.backend.open_allowed_app(
                app_key, extra_app_specs=dict(self._session_approved_apps)
            )
        else:
            ok, hwnd, pid, label, err = self.backend.open_allowed_app(app_key)
        if not ok or not pid or not hwnd:
            with self._lock:
                self._locked_pid = prev_pid
            return (False, err or f"Unable to open {app_key}.")
        with self._lock:
            self._consecutive_switch_failures.pop(app_key, None)
            self._active_app_key = app_key
            self._locked_hwnd = hwnd
            self._locked_pid = pid
            self._verified_save_path = None
            if app_key == "notepad":
                self._locked_tab_name = label
                self._locked_tab_rid = str(getattr(self.backend, "last_locked_tab_rid", "") or "")
            else:
                self._locked_tab_name = ""
                self._locked_tab_rid = ""
        return (True, f"Opened and locked {label}.")

    async def _session_loop(self) -> None:
        log = self._action_log
        assert log is not None

        ok_open, open_msg = self._open_and_lock_app(self._active_app_key)
        if not ok_open:
            log.append(
                step_no=0,
                phase="lock_app",
                target_app=self._active_app_key,
                action="open_app",
                policy_outcome="block",
                policy_reason="app_open_unverified",
                result_ok=False,
                error_code="app_open_unverified",
            )
            self._set_state(ControlState.ERROR, open_msg, clear_highlight=True)
            return

        log.append(
            step_no=0,
            phase="lock_app",
            target_app=self._active_app_key,
            action="open_app",
            window_context=WindowContextKind.NOTEPAD_EDITOR.value if self._active_app_key == "notepad" else WindowContextKind.ALLOWED_APP_WINDOW.value,
            policy_outcome="allow",
            policy_reason="locked_allowed_app",
            result_ok=True,
        )
        self._start_focus_watchdog()

        last_summary = open_msg
        use_screenshot_fallback_next = False
        save_dir = self.config.save_dir
        save_dir_name = save_dir.name or "olirm_control_workspace"

        while not self._stop_event.is_set():
            if not self._wait_if_paused():
                return

            limit_reason = self._check_limits()
            if limit_reason:
                self.stop(reason=limit_reason)
                return

            if self._redirect_event.is_set():
                self._redirect_event.clear()
                use_screenshot_fallback_next = False
                last_summary = "User redirected the task; re-observed fresh UIA state."

            with self._lock:
                step_no = self._step_count + 1
                self._step_count = step_no
            self._set_state(ControlState.OBSERVING, f"Step {step_no}/{self.config.max_steps}: Observing {self._active_target_label()} via UIA...")

            step_t0 = time.monotonic()
            t_obs0 = time.monotonic()
            obs_kwargs: dict[str, Any] = {
                "locked_pid": self._locked_pid,
                "locked_hwnd": self._locked_hwnd,
                "locked_tab_name": self._locked_tab_name,
                "allowed_saved_basenames": self._allowed_saved_basenames,
                "allowed_unsaved_labels": self._allowed_unsaved_labels,
                "locked_tab_rid": self._locked_tab_rid,
                "active_app_key": self._active_app_key,
                "allowed_apps": self._effective_allowed_apps(),
            }
            if self._session_approved_apps:
                obs_kwargs["extra_app_specs"] = dict(self._session_approved_apps)
            obs = self.backend.observe_uia(**obs_kwargs)
            observe_ms = int((time.monotonic() - t_obs0) * 1000)
            if self._stop_event.is_set():
                return
            if self._redirect_event.is_set():
                continue

            if obs.window_context == WindowContextKind.UNCLEAR_LOGIN_OR_PAYMENT:
                reason = "Possible login, code, or payment screen detected — handing control to you."
                log.append(
                    step_no=step_no,
                    phase="handoff",
                    target_app=self._active_app_key,
                    window_context=obs.window_context.value,
                    policy_outcome="handoff_user",
                    policy_reason="handoff_login_or_payment",
                    result_ok=True,
                )
                with self._lock:
                    self._handoff_reason = reason
                self._record_step(step_no=step_no, action="handoff_user", label="Handed to you", status="handoff", detail=reason)
                self._pause_event.set()
                self._set_state(ControlState.HANDOFF_USER, reason, clear_highlight=True)
                last_summary = reason
                continue

            if obs.error == "tab_changed":
                log.append(
                    step_no=step_no,
                    phase="observe",
                    target_app=self._active_app_key,
                    observation_mode="uia",
                    window_context=WindowContextKind.FOREIGN_OR_UNKNOWN.value,
                    policy_outcome="block",
                    policy_reason="tab_changed_away_from_locked_blank_tab",
                    result_ok=False,
                    stop_reason="tab_changed",
                )
                self.stop(reason="tab_changed")
                return

            if obs.window_context in {WindowContextKind.FOREIGN_OR_UNKNOWN, WindowContextKind.BLOCKED_APP_OR_WINDOW}:
                stop_r = "blocked_app" if obs.window_context == WindowContextKind.BLOCKED_APP_OR_WINDOW else "focus_lost"
                log.append(
                    step_no=step_no,
                    phase="observe",
                    target_app=self._active_app_key,
                    observation_mode="uia",
                    window_context=obs.window_context.value,
                    policy_outcome="block",
                    policy_reason="blocked_or_foreign_window",
                    result_ok=False,
                    stop_reason=stop_r,
                )
                self.stop(reason=stop_r)
                return

            if (use_screenshot_fallback_next or not obs.controls) and self._locked_pid:
                shot = self.backend.capture_window_screenshot_fallback(
                    hwnd=obs.hwnd or (self._locked_hwnd or 0),
                    window_rect=obs.window_rect,
                    locked_pid=self._locked_pid,
                    active_app_key=self._active_app_key,
                )
                if shot:
                    obs.screenshot_bytes = shot
                    obs.observation_mode = "screenshot_fallback"
                use_screenshot_fallback_next = False

            with self._lock:
                self._observation_mode = obs.observation_mode

            self._set_state(
                ControlState.PLANNING,
                f"Step {step_no}/{self.config.max_steps}: Planning via Gemini ({'Screenshot Fallback' if obs.observation_mode == 'screenshot_fallback' else 'UIA'})...",
            )
            with self._lock:
                goal_copy = self._goal
                redirects_copy = list(self._redirects)
                recent_steps_copy = [
                    f"[{s.step_no}] {s.label}"
                    for s in self._steps[-10:]
                    if s.label
                ]

            def _on_gemini_wait(msg: str) -> None:
                self._set_state(ControlState.PLANNING, msg)

            t0 = time.monotonic()
            with self._lock:
                self._planning_started_monotonic = t0
            deadline_mono = (self._started_monotonic + self.config.timeout_seconds) if self._started_monotonic else None
            try:
                proposal, disclosure, inj_warnings = await self.planner.plan_next_step(
                    user_goal=goal_copy,
                    user_redirects=redirects_copy,
                    obs=obs,
                    save_dir_name=save_dir_name,
                    step_no=step_no,
                    max_steps=self.config.max_steps,
                    last_action_summary=last_summary,
                    recent_steps=recent_steps_copy,
                    allowed_apps=self.config.allowed_apps,
                    on_disclosure=self._on_disclosure,
                    on_wait_status=_on_gemini_wait,
                    deadline_monotonic=deadline_mono,
                    stop_event=self._stop_event,
                )
            finally:
                with self._lock:
                    if self._planning_started_monotonic > 0:
                        self._gemini_wait_seconds += max(0.0, time.monotonic() - self._planning_started_monotonic)
                        self._planning_started_monotonic = 0.0
            plan_ms = int((time.monotonic() - t0) * 1000)

            if self._stop_event.is_set():
                return
            if self._redirect_event.is_set():
                continue

            decision = self.policy.evaluate(
                proposal,
                obs,
                locked_pid=self._locked_pid,
                locked_hwnd=self._locked_hwnd,
                locked_tab_name=self._locked_tab_name,
                save_dir=save_dir,
                allowed_saved_basenames=self._allowed_saved_basenames,
                allowed_unsaved_labels=self._allowed_unsaved_labels,
                locked_tab_rid=self._locked_tab_rid,
                active_app_key=self._active_app_key,
                allowed_apps=self._effective_allowed_apps(),
                extra_app_specs=dict(self._session_approved_apps),
                last_shortcut=self._last_shortcut,
                pending_save_path=str(self._verified_save_path or ""),
                require_exe_path=isinstance(self.backend, WindowsControlBackend),
                confirmed=False,
            )

            base_log_fields: dict[str, Any] = {
                "step_no": step_no,
                "target_app": self._active_app_key,
                "window_context": obs.window_context.value,
                "action": proposal.action,
                "observation_mode": obs.observation_mode,
                "gemini_model": disclosure.model,
                "gemini_disclosure": disclosure.summary_text,
                "screenshot_sent_bytes": disclosure.screenshot_bytes_len,
                "screenshot_stored": False,
                "policy_outcome": decision.outcome.value,
                "policy_reason": decision.reason,
                "policy_category": decision.category,
                "duration_ms": plan_ms,
                "observe_ms": observe_ms,
                "plan_ms": plan_ms,
            }
            if inj_warnings:
                base_log_fields["injection_warning"] = ",".join(inj_warnings)

            if decision.outcome == PolicyOutcome.BLOCK:
                log.append(**base_log_fields, phase="policy_block", result_ok=False)
                self._record_step(
                    step_no=step_no,
                    action=proposal.action,
                    label=f"Blocked: {proposal.action}",
                    status="blocked",
                    observation_mode=obs.observation_mode,
                    detail=decision.reason,
                )
                last_summary = f"Blocked by policy ({decision.category}): {decision.reason}"
                continue

            if decision.outcome == PolicyOutcome.HANDOFF_USER:
                log.append(**base_log_fields, phase="handoff", result_ok=True)
                with self._lock:
                    self._handoff_reason = decision.reason
                self._record_step(
                    step_no=step_no,
                    action=proposal.action,
                    label="Handed to you",
                    status="handoff",
                    observation_mode=obs.observation_mode,
                    detail=decision.reason,
                )
                self._pause_event.set()
                self._set_state(ControlState.HANDOFF_USER, decision.reason, clear_highlight=True)
                last_summary = decision.reason
                continue

            user_confirmed = False
            if decision.outcome == PolicyOutcome.ASK_USER:
                self._record_step(
                    step_no=step_no,
                    action=proposal.action,
                    label=f"Awaiting confirm: {proposal.action}",
                    status="waiting",
                    observation_mode=obs.observation_mode,
                    detail=decision.reason,
                )
                user_confirmed = self._await_confirmation(proposal.action, decision.reason)
                if self._stop_event.is_set():
                    return
                if self._redirect_event.is_set():
                    continue
                if not user_confirmed:
                    log.append(**base_log_fields, phase="confirm_denied", user_confirmed=False, result_ok=False)
                    self._record_step(
                        step_no=step_no,
                        action=proposal.action,
                        label=f"Denied: {proposal.action}",
                        status="blocked",
                        observation_mode=obs.observation_mode,
                        detail="User denied or confirmation timed out.",
                    )
                    last_summary = f"User denied '{proposal.action}'."
                    continue
                decision = self.policy.evaluate(
                    proposal,
                    obs,
                    locked_pid=self._locked_pid,
                    locked_hwnd=self._locked_hwnd,
                    locked_tab_name=self._locked_tab_name,
                    save_dir=save_dir,
                    allowed_saved_basenames=self._allowed_saved_basenames,
                    allowed_unsaved_labels=self._allowed_unsaved_labels,
                    locked_tab_rid=self._locked_tab_rid,
                    active_app_key=self._active_app_key,
                    allowed_apps=self._effective_allowed_apps(),
                    extra_app_specs=dict(self._session_approved_apps),
                    last_shortcut=self._last_shortcut,
                    pending_save_path=str(self._verified_save_path or ""),
                    require_exe_path=isinstance(self.backend, WindowsControlBackend),
                    confirmed=True,
                )
                if decision.outcome != PolicyOutcome.ALLOW:
                    log.append(**base_log_fields, phase="policy_block_after_confirm", user_confirmed=True, result_ok=False)
                    continue
                if decision.category == "approve_new_app" and decision.resolved_app_path:
                    raw_target = str(proposal.params.get("app") or "").strip()
                    if is_blocked_app_or_window(app_name=raw_target, resolved_path=decision.resolved_app_path):
                        log.append(**base_log_fields, phase="policy_block_after_confirm", user_confirmed=True, result_ok=False)
                        continue
                    # Windows exe paths: use PureWindowsPath so the key is derived
                    # identically on every platform (posix Path ignores backslashes).
                    win_exe = PureWindowsPath(decision.resolved_app_path)
                    exe_base = win_exe.name.lower()
                    app_key = normalize_app_key(exe_base)
                    with self._lock:
                        self._session_approved_apps[app_key] = AllowedAppSpec(
                            key=app_key,
                            display_name=win_exe.stem,
                            launch_exe=decision.resolved_app_path,
                            process_names=frozenset({exe_base, exe_base.removesuffix(".exe")}),
                        )

            action_enum = AllowedAction(proposal.action)
            if action_enum == AllowedAction.FINISH:
                summary = str(proposal.params.get("summary") or "Task completed.")[:200]
                log.append(**base_log_fields, phase="finish", result_ok=True, user_confirmed=user_confirmed)
                self._record_step(step_no=step_no, action="finish", label="Done", status="ok", observation_mode=obs.observation_mode, detail=summary)
                self._set_state(ControlState.COMPLETED, summary, clear_highlight=True)
                return

            if action_enum == AllowedAction.CANNOT_DO:
                reason = str(proposal.params.get("reason") or "Cannot complete this task safely.")[:200]
                log.append(**base_log_fields, phase="cannot_do", stop_reason="cannot_do", result_ok=False)
                self._record_step(step_no=step_no, action="cannot_do", label="Cannot do", status="stopped", detail=reason)
                self.stop(reason="cannot_do")
                self._set_state(ControlState.STOPPED, f"Cannot do: {reason}", clear_highlight=True)
                return

            if action_enum == AllowedAction.ASK_USER:
                q = str(proposal.params.get("question") or "Please clarify how to proceed.")[:200]
                log.append(**base_log_fields, phase="ask_user", result_ok=True)
                self._record_step(step_no=step_no, action="ask_user", label="Waiting for input", status="waiting", observation_mode=obs.observation_mode, detail=q)
                self._pause_event.set()
                self._set_state(ControlState.PAUSED, f"Question: {q}", clear_highlight=True)
                last_summary = "Asked user for clarification."
                continue

            if action_enum == AllowedAction.LIST_WINDOWS:
                wins = self.backend.list_allowlisted_windows(self.config.allowed_apps)
                names = ", ".join(sorted({w.get("display_name", w.get("app_key", "")) for w in wins if w})) or "(none open)"
                log.append(**base_log_fields, phase="list_windows", result_ok=True)
                self._record_step(step_no=step_no, action="list_windows", label=f"Allowed windows: {names}", status="ok")
                last_summary = f"Visible approved windows: {names}."
                continue

            if action_enum == AllowedAction.OBSERVE_UIA:
                log.append(**base_log_fields, phase="observe_uia", result_ok=True)
                self._record_step(step_no=step_no, action="observe_uia", label="Observed UIA", status="ok")
                last_summary = "Refreshed UIA observation."
                continue

            if action_enum == AllowedAction.OBSERVE_SCREENSHOT_FALLBACK:
                use_screenshot_fallback_next = True
                log.append(**base_log_fields, phase="request_screenshot_fallback", result_ok=True)
                self._record_step(step_no=step_no, action="observe_screenshot_fallback", label="Screenshot fallback queued", status="ok", observation_mode="screenshot_fallback")
                last_summary = "Queued one-time window-cropped screenshot fallback."
                continue

            if action_enum == AllowedAction.WAIT:
                secs = max(0.1, min(3.0, float(proposal.params.get("seconds") or 0.5)))
                self._stop_event.wait(secs)
                log.append(**base_log_fields, phase="wait", result_ok=True)
                self._record_step(step_no=step_no, action="wait", label=f"Waited {secs:.1f}s", status="ok")
                last_summary = f"Waited {secs:.1f}s."
                continue

            if self._stop_event.is_set():
                return
            if self._redirect_event.is_set():
                continue

            t_exec0 = time.monotonic()
            ok_exec, exec_summary, extra_log = self._execute_action(action_enum, proposal, obs, decision, step_no)
            exec_ms = int((time.monotonic() - t_exec0) * 1000)
            step_duration_ms = int((time.monotonic() - step_t0) * 1000)
            extra_log["exec_ms"] = exec_ms
            extra_log["step_duration_ms"] = step_duration_ms
            log.append(**base_log_fields, **extra_log, phase="execute", user_confirmed=user_confirmed, result_ok=ok_exec)
            self._record_step(
                step_no=step_no,
                action=action_enum.value,
                label=exec_summary,
                status="ok" if ok_exec else "error",
                observation_mode=obs.observation_mode,
            )
            last_summary = exec_summary

            if not ok_exec and extra_log.get("error_code") == "calculator_result_mismatch":
                self.stop(reason="calculator_result_mismatch")
                self._set_state(ControlState.STOPPED, exec_summary, clear_highlight=True)
                return

            if not ok_exec and action_enum in {AllowedAction.OPEN_APP, AllowedAction.FOCUS_APP} and extra_log.get("error_code") == "app_switch_failed":
                target_key = normalize_app_key(str(proposal.params.get("app") or ""))
                fail_count = self._consecutive_switch_failures.get(target_key, 0) + 1
                self._consecutive_switch_failures[target_key] = fail_count
                if fail_count >= 2:
                    spec = ALLOWED_APP_SPECS.get(target_key) or self._session_approved_apps.get(target_key)
                    display_name = spec.display_name if spec else (target_key.title() or "The app")
                    self.stop(reason="app_switch_failed")
                    self._set_state(
                        ControlState.STOPPED,
                        f"{display_name} did not come to the foreground after 2 tries. Please click {display_name} once, then press Start to retry.",
                        clear_highlight=True,
                    )
                    return

            if not ok_exec and exec_summary in {"focus_lost", "tab_changed", "type_verification_failed"}:
                if exec_summary == "type_verification_failed":
                    self.stop(reason="type_verification_failed")
                    self._set_state(
                        ControlState.STOPPED,
                        "Stopped: Typed text could not be verified (content mismatch or unreadable field).",
                        clear_highlight=True,
                    )
                else:
                    self.stop(reason=exec_summary)
                return

            if proposal.needs_screenshot_fallback:
                use_screenshot_fallback_next = True

            if self._stop_event.is_set():
                return

            self._set_state(ControlState.VERIFYING, f"Step {step_no}: Verifying...", clear_highlight=True)
            self._stop_event.wait(0.15)

    def _execute_action(
        self,
        action: AllowedAction,
        proposal: StepProposal,
        obs: ScreenObservation,
        decision: Any,
        step_no: int,
    ) -> tuple[bool, str, dict[str, Any]]:
        extra: dict[str, Any] = {}

        if action in {AllowedAction.OPEN_APP, AllowedAction.FOCUS_APP}:
            target_key = normalize_app_key(str(proposal.params.get("app") or ""))
            # Guard against carrying a wrong Calculator answer into another app.
            if self._active_app_key == "calculator" and target_key != "calculator":
                arith = extract_goal_arithmetic(self._goal, self._redirects)
                if arith is not None:
                    expr_str, expected_val = arith
                    actual_val = parse_calculator_display(obs.document_text_preview)
                    if actual_val is not None and not _decimals_match(actual_val, expected_val):
                        extra["error_code"] = "calculator_result_mismatch"
                        return (
                            False,
                            f"Stopped: Calculator showed {_fmt_decimal(actual_val)}, expected {_fmt_decimal(expected_val)} for {expr_str}. Refusing to type a wrong answer.",
                            extra,
                        )
            self._set_state(ControlState.ACTING, f"Step {step_no}: Switching to {target_key}")
            ok, msg = self._open_and_lock_app(target_key)
            if not ok:
                extra["error_code"] = "app_switch_failed"
            return (ok, msg, extra)

        assert self._locked_pid is not None and self._locked_hwnd is not None

        if action == AllowedAction.CLICK_CONTROL:
            cid = proposal.params.get("control_id")
            is_save_commit_click = False
            if cid is not None:
                ctrl = next((c for c in obs.controls if c.id == int(cid)), None)
                if ctrl is None:
                    return (False, "Control missing", {"error_code": "missing_control"})
                if (
                    obs.window_context == WindowContextKind.NOTEPAD_SAVE_DIALOG
                    and (ctrl.name or "").strip().lower() == "save"
                    and decision.safe_save_path
                ):
                    is_save_commit_click = True
                    ok_chk, err_chk = self._preflight_save_commit(Path(decision.safe_save_path))
                    if not ok_chk:
                        extra["error_code"] = err_chk
                        return (False, "Blocked Save click: File name box does not match verified workspace path.", extra)
                extra["control_id"] = ctrl.id
                extra["control_type"] = ctrl.control_type
                self._set_state(
                    ControlState.ACTING,
                    f"Step {step_no}: Clicking #{ctrl.id} ({ctrl.control_type})",
                    highlight_rect=ctrl.rect,
                    highlight_label=f"#{ctrl.id} {ctrl.control_type}",
                )
                cx, cy = ctrl.center
                invoke_fn = getattr(self.backend, "execute_invoke_control", None)
                ok = False
                err = "invoke_pattern_unavailable"
                if callable(invoke_fn) and (ctrl.name or ctrl.automation_id):
                    ok, err = invoke_fn(
                        name=ctrl.name,
                        control_type=ctrl.control_type,
                        automation_id=ctrl.automation_id,
                        locked_pid=self._locked_pid,
                        active_app_key=self._active_app_key,
                    )
                    if not ok and err in {"foreign_process", "pid_mismatch"}:
                        extra["error_code"] = err
                        return (False, "focus_lost", extra)
                    if not ok and err == "password_field":
                        extra["error_code"] = err
                        return (False, "Blocked before click (password field)", extra)
                if not ok and err in {"invoke_pattern_unavailable", "control_not_found"}:
                    ok, err = self.backend.execute_click(cx, cy)
            else:
                cx = int(proposal.params.get("x") or 0)
                cy = int(proposal.params.get("y") or 0)
                self._set_state(
                    ControlState.ACTING,
                    f"Step {step_no}: Visual fallback click",
                    highlight_rect=(cx - 18, cy - 18, cx + 18, cy + 18),
                    highlight_label="Click",
                )
                ok, err = self.backend.execute_click(cx, cy)
            if ok and decision.safe_save_path and is_save_commit_click:
                target_p = Path(decision.safe_save_path)
                self._allowed_saved_basenames.add(target_p.name)
                extra["save_target_relpath"] = target_p.name
                ok_sv, sv_msg, sv_code = self._verify_save_committed(target_p)
                extra["save_verified"] = ok_sv
                if not ok_sv:
                    extra["error_code"] = sv_code
                    return (False, sv_msg, extra)
                self._verified_save_path = None
                return (True, sv_msg, extra)
            if ok:
                if cid is not None:
                    ctrl_name_low = str(ctrl.name or "").strip().lower()
                    ctrl_aid_low = str(ctrl.automation_id or "").strip().lower()
                    is_calc_equals = self._active_app_key == "calculator" and (
                        ctrl_name_low in {"equals", "="} or ctrl_aid_low == "equalbutton"
                    )
                    if is_calc_equals:
                        arith = extract_goal_arithmetic(self._goal, self._redirects)
                        if arith is not None:
                            expr_str, expected_val = arith
                            self._stop_event.wait(0.15)
                            post_obs = self.backend.observe_uia(
                                locked_pid=self._locked_pid,
                                locked_hwnd=self._locked_hwnd,
                                locked_tab_name="",
                                allowed_saved_basenames=(),
                                active_app_key="calculator",
                                allowed_apps=self._effective_allowed_apps(),
                            )
                            actual_val = parse_calculator_display(post_obs.document_text_preview)
                            if actual_val is None or not _decimals_match(actual_val, expected_val):
                                shown = _fmt_decimal(actual_val) if actual_val is not None else "unreadable"
                                return (
                                    False,
                                    f"Stopped: Calculator showed {shown}, expected {_fmt_decimal(expected_val)} for {expr_str}. Refusing to type a wrong answer.",
                                    {"error_code": "calculator_result_mismatch"},
                                )
                    safe_name = re.sub(r"[\x00-\x1f\x7f]+", " ", str(ctrl.name or "")).strip()[:48]
                    safe_type = re.sub(r"[\x00-\x1f\x7f]+", " ", str(ctrl.control_type or "Control")).strip()[:32]
                    label = (
                        f"Clicked '{safe_name}' ({safe_type}) successfully."
                        if safe_name
                        else f"Clicked {safe_type} control successfully."
                    )
                else:
                    label = "Clicked target position successfully."
                return (True, label, {})
            return (False, f"Click failed: {err}", {"error_code": err})

        if action == AllowedAction.TYPE_TEXT:
            text = str(proposal.params.get("text") or "")
            in_save_dlg = obs.window_context == WindowContextKind.NOTEPAD_SAVE_DIALOG
            if decision.safe_save_path:
                save_path = Path(decision.safe_save_path)
                save_path.parent.mkdir(parents=True, exist_ok=True)
                text_to_type = str(save_path)
                extra["save_target_relpath"] = save_path.name
                self._allowed_saved_basenames.add(save_path.name)
            else:
                text_to_type = text

            if in_save_dlg:
                focus_fn = getattr(self.backend, "focus_save_filename_edit", None)
                if callable(focus_fn):
                    ok_f, _cur_fn, f_err = focus_fn(
                        locked_pid=self._locked_pid,
                        locked_hwnd=self._locked_hwnd,
                    )
                    if not ok_f:
                        extra["error_code"] = f_err
                        if f_err in {"pid_mismatch", "foreign_process"}:
                            return (False, "focus_lost", extra)
                        return (False, f"Could not focus Save As File name box ({f_err}).", extra)
                    self._stop_event.wait(0.08)

            ok_v, v_err, fe = self.backend.verify_before_type(
                locked_pid=self._locked_pid,
                locked_hwnd=self._locked_hwnd,
                active_app_key=self._active_app_key,
            )
            if not ok_v:
                extra["error_code"] = v_err
                if v_err in {"pid_mismatch", "foreign_process"}:
                    return (False, "focus_lost", extra)
                return (False, "Blocked before typing (focus/password check)", extra)

            if fe is not None:
                extra["control_type"] = fe.control_type
                self._set_state(
                    ControlState.ACTING,
                    f"Step {step_no}: Typing {len(text_to_type)} chars",
                    highlight_rect=fe.rect if fe.width > 0 else None,
                    highlight_label=f"Type ({len(text_to_type)} chars)",
                )
            append_mode = obs.window_context in {WindowContextKind.NOTEPAD_EDITOR, WindowContextKind.ALLOWED_APP_WINDOW}
            before_norm = ""
            if append_mode:
                ok_pre, pre_raw, pre_err = self.backend.read_focused_text(
                    locked_pid=self._locked_pid,
                    locked_hwnd=self._locked_hwnd,
                    active_app_key=self._active_app_key,
                )
                if not ok_pre:
                    if pre_err in {"password_field", "pid_mismatch", "foreign_process"}:
                        extra["error_code"] = pre_err
                        return (False, "focus_lost" if pre_err in {"pid_mismatch", "foreign_process"} else "Blocked before typing (password check)", extra)
                    before_norm = normalize_line_endings(obs.document_text_preview or "")
                else:
                    before_norm = normalize_line_endings(pre_raw)

            ok, typed, err = self.backend.execute_type(
                text_to_type,
                locked_pid=self._locked_pid,
                stop_event=self._stop_event,
                chunk_size=self.config.type_chunk_size,
                chunk_delay=self.config.type_chunk_delay_seconds,
                append=append_mode,
                active_app_key=self._active_app_key,
            )
            extra["typed_chars"] = typed
            if not ok:
                extra["error_code"] = err
                return (False, err if err in {"focus_lost", "stopped"} else f"Type failed: {err}", extra)

            self._stop_event.wait(0.15)
            ok_read, actual_raw, _ = self.backend.read_focused_text(
                locked_pid=self._locked_pid,
                locked_hwnd=self._locked_hwnd,
                active_app_key=self._active_app_key,
            )
            if not ok_read:
                extra["error_code"] = "type_verification_failed"
                return (False, "type_verification_failed", extra)

            typed_norm = normalize_line_endings(text_to_type)
            actual_norm = normalize_line_endings(actual_raw)
            if append_mode:
                if len(before_norm) >= 99000:
                    verified = actual_norm.endswith(typed_norm)
                else:
                    verified = actual_norm == (before_norm + typed_norm)
            else:
                verified = actual_norm == typed_norm or (
                    bool(decision.safe_save_path)
                    and actual_norm == Path(decision.safe_save_path).name
                )
            if not verified:
                extra["error_code"] = "type_verification_failed"
                return (False, "type_verification_failed", extra)
            if decision.safe_save_path and in_save_dlg:
                with self._lock:
                    self._verified_save_path = Path(decision.safe_save_path)
            if self._active_app_key == "notepad" and append_mode:
                unsaved_label = unsaved_tab_title_from_text(actual_norm)
                if unsaved_label:
                    with self._lock:
                        self._allowed_unsaved_labels.add(unsaved_label)
            return (True, f"Typed & verified {typed} chars", extra)

        if action == AllowedAction.PRESS_SHORTCUT:
            sc = normalize_shortcut(str(proposal.params.get("keys") or ""))
            extra["shortcut"] = sc
            fg_now = self.backend.get_foreground_info()
            exe_now = str(getattr(fg_now, "exe_path", "") or "")
            exe_now_ok = (
                is_trusted_app_exe_path(self._active_app_key, exe_now, dict(self._session_approved_apps))
                if (exe_now or isinstance(self.backend, WindowsControlBackend))
                else True
            )
            if fg_now.process_name.lower() not in self._active_allowed_procs() or not exe_now_ok or fg_now.pid != self._locked_pid:
                extra["error_code"] = "focus_lost"
                return (False, "focus_lost", extra)
            is_save_commit_enter = sc == "enter" and obs.window_context == WindowContextKind.NOTEPAD_SAVE_DIALOG
            if is_save_commit_enter:
                if not decision.safe_save_path:
                    extra["error_code"] = "save_path_unverified"
                    return (False, "Blocked Save Enter: no validated workspace path.", extra)
                ok_chk, err_chk = self._preflight_save_commit(Path(decision.safe_save_path))
                if not ok_chk:
                    extra["error_code"] = err_chk
                    return (False, "Blocked Save Enter: File name box does not match verified workspace path.", extra)
            self._set_state(ControlState.ACTING, f"Step {step_no}: Shortcut {sc.upper()}")
            ok, err = self.backend.execute_shortcut(sc)
            if ok:
                self._last_shortcut = sc
                if self._active_app_key == "notepad" and sc in {"ctrl+s", "ctrl+shift+s"}:
                    with self._lock:
                        self._verified_save_path = None
                    # With the fast persistent UIA helper, wait briefly for Save As (#32770) to appear.
                    dl = time.monotonic() + 2.5
                    orig_hwnd = int(self._locked_hwnd or 0)
                    while time.monotonic() < dl and not self._stop_event.is_set():
                        fg_s = self.backend.get_foreground_info()
                        if fg_s.hwnd and fg_s.pid == self._locked_pid and (
                            fg_s.window_class == "#32770" or fg_s.hwnd != orig_hwnd
                        ):
                            time.sleep(0.15)
                            break
                        self._stop_event.wait(0.08)
                elif is_save_commit_enter and decision.safe_save_path:
                    target_p = Path(decision.safe_save_path)
                    self._allowed_saved_basenames.add(target_p.name)
                    extra["save_target_relpath"] = target_p.name
                    ok_sv, sv_msg, sv_code = self._verify_save_committed(target_p)
                    extra["save_verified"] = ok_sv
                    if not ok_sv:
                        extra["error_code"] = sv_code
                        return (False, sv_msg, extra)
                    with self._lock:
                        self._verified_save_path = None
                    return (True, sv_msg, extra)
            else:
                extra["error_code"] = err
            return (ok, f"Pressed {sc.upper()}" if ok else f"Shortcut failed: {err}", extra)

        if action == AllowedAction.SCROLL:
            direction = str(proposal.params.get("direction") or "down").lower()
            amount = max(1, min(10, int(proposal.params.get("amount") or 4)))
            self._set_state(ControlState.ACTING, f"Step {step_no}: Scrolling {direction}")
            ok, err = self.backend.execute_scroll(direction, amount)
            return (ok, f"Scrolled {direction}" if ok else f"Scroll failed: {err}", {} if ok else {"error_code": err})

        return (False, "Unsupported action", {"error_code": "unsupported"})

    def _preflight_save_commit(self, target_path: Path) -> tuple[bool, str]:
        """Fail-closed gate before Enter or Save click in Notepad Save As (#32770)."""
        assert self._locked_pid is not None and self._locked_hwnd is not None
        if self._verified_save_path is None:
            return (False, "save_path_unverified")
        if str(self._verified_save_path.resolve(strict=False)).lower() != str(target_path.resolve(strict=False)).lower():
            return (False, "save_path_mismatch")
        ok_fn, actual_fn, _ = self.backend.read_focused_text(
            locked_pid=self._locked_pid,
            locked_hwnd=self._locked_hwnd,
            active_app_key=self._active_app_key,
        )
        if not ok_fn:
            focus_fn = getattr(self.backend, "focus_save_filename_edit", None)
            if callable(focus_fn):
                ok_fn, actual_fn, _ = focus_fn(
                    locked_pid=self._locked_pid,
                    locked_hwnd=self._locked_hwnd,
                )
        norm_actual = normalize_line_endings(actual_fn).strip().strip('"').lower()
        expected_full = str(target_path).strip().lower()
        expected_name = target_path.name.strip().lower()
        if not ok_fn or norm_actual not in {expected_full, expected_name}:
            return (False, "save_path_unverified")
        return (True, "ok")

    def _verify_save_committed(self, target_path: Path) -> tuple[bool, str, str]:
        """Wait for Save As to close and verify target file exists strictly inside save_dir."""
        save_root = Path(self.config.save_dir).resolve(strict=False)
        resolved = target_path.resolve(strict=False)
        try:
            in_dir = resolved.is_relative_to(save_root)
        except Exception:
            in_dir = False
        if not in_dir:
            return (False, "Save verification failed: target path outside workspace.", "save_path_outside_workspace")

        orig_hwnd = int(self._locked_hwnd or 0)
        require_disk = bool(getattr(self.backend, "verify_saved_file_on_disk", False))
        dl = time.monotonic() + 2.5
        while time.monotonic() < dl and not self._stop_event.is_set():
            fg = self.backend.get_foreground_info()
            # If Confirm Save As dialog popped up, let the next policy step ask the user (never auto-overwrite).
            if fg.hwnd and fg.pid == self._locked_pid and fg.window_class == "#32770":
                win_title_fn = getattr(self.backend, "_window_title", None)
                t_low = str(win_title_fn(fg.hwnd) if callable(win_title_fn) else "").lower()
                if "confirm" in t_low or "replace" in t_low:
                    return (True, "Overwrite confirmation dialog opened; awaiting user decision.", "confirm_overwrite_opened")
            if resolved.exists() and (fg.hwnd == orig_hwnd or fg.window_class != "#32770"):
                return (True, f"Saved & verified {resolved.name} in workspace folder", "ok")
            if not require_disk and fg.window_class != "#32770":
                return (True, f"Saved {resolved.name} (mock backend)", "ok")
            self._stop_event.wait(0.08)

        if require_disk:
            if resolved.exists() and resolved.is_file():
                return (True, f"Saved & verified {resolved.name} in workspace folder", "ok")
            return (False, f"Save verification failed: '{resolved.name}' was not created in workspace folder.", "save_verification_failed")
        return (True, f"Saved {resolved.name} (mock backend)", "ok")
