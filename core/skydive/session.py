"""Interruptible & redirectable Skydive v1 session manager (Notepad blank-tab locked)."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path
import threading
import time
from typing import Any, Callable
import uuid

from core.skydive.action_log import SkydiveActionLog
from core.skydive.models import (
    AllowedAction,
    GeminiPayloadDisclosure,
    PolicyOutcome,
    ScreenObservation,
    SkydiveConfig,
    SkydiveSnapshot,
    SkydiveState,
    StepProposal,
    StepRecord,
    WindowContextKind,
)
from core.skydive.planner import SkydivePlanner
from core.skydive.policy import SkydivePolicy, normalize_shortcut, unsaved_tab_title_from_text
from core.skydive.uia_backend import SkydiveBackend, normalize_line_endings

logger = logging.getLogger("nuvos.skydive.session")


class SkydiveSessionManager:
    """Runs a bounded, interruptible, redirectable Skydive v1 task in a new blank Notepad tab."""

    def __init__(
        self,
        *,
        backend: SkydiveBackend,
        planner: SkydivePlanner,
        config: SkydiveConfig | None = None,
        policy: SkydivePolicy | None = None,
        on_snapshot: Callable[[SkydiveSnapshot], None] | None = None,
        on_confirm_voice: Callable[[str, threading.Event], bool | None] | None = None,
    ) -> None:
        self.backend = backend
        self.planner = planner
        self.config = (config or SkydiveConfig()).normalized()
        self.policy = policy or SkydivePolicy()
        self._on_snapshot = on_snapshot
        self._on_confirm_voice = on_confirm_voice

        self._lock = threading.Lock()
        self._overlay_hwnds: set[int] = set()
        self._state = SkydiveState.IDLE
        self._session_id = ""
        self._goal = ""
        self._redirects: list[str] = []
        self._step_count = 0
        self._started_monotonic = 0.0
        self._stop_reason = ""
        self._status_detail = "Ready — enter a task for a new blank Notepad tab"
        self._observation_mode = "uia"
        self._last_disclosure: GeminiPayloadDisclosure | None = None
        self._pending_confirm_reason = ""
        self._pending_confirm_action = ""
        self._steps: list[StepRecord] = []
        self._highlight_rect: tuple[int, int, int, int] | None = None
        self._highlight_label = ""

        self._locked_pid: int | None = None
        self._locked_hwnd: int | None = None
        self._locked_tab_name = ""
        self._locked_tab_rid = ""
        self._allowed_saved_basenames: set[str] = set()
        self._allowed_unsaved_labels: set[str] = set()
        self._last_shortcut = ""

        self._stop_event = threading.Event()
        self._pause_event = threading.Event()
        self._redirect_event = threading.Event()
        self._confirm_event = threading.Event()
        self._confirm_value: bool | None = None

        self._action_log: SkydiveActionLog | None = None
        self._worker_thread: threading.Thread | None = None
        self._watchdog_thread: threading.Thread | None = None

    @property
    def is_running(self) -> bool:
        with self._lock:
            return self._state in {
                SkydiveState.OBSERVING,
                SkydiveState.PLANNING,
                SkydiveState.WAITING_CONFIRMATION,
                SkydiveState.ACTING,
                SkydiveState.VERIFYING,
                SkydiveState.PAUSED,
            }

    @property
    def is_paused(self) -> bool:
        return self._pause_event.is_set()

    @property
    def action_log_path(self) -> Path | None:
        return self._action_log.file_path if self._action_log is not None else None

    def set_snapshot_callback(self, cb: Callable[[SkydiveSnapshot], None] | None) -> None:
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

    def snapshot(self) -> SkydiveSnapshot:
        with self._lock:
            elapsed = (
                max(0.0, time.monotonic() - self._started_monotonic)
                if self._started_monotonic > 0
                else 0.0
            )
            entries = tuple(self._action_log.entries()) if self._action_log is not None else ()
            return SkydiveSnapshot(
                state=self._state,
                session_id=self._session_id,
                target_app="Notepad (New Blank Tab)",
                goal=self._goal,
                redirects=tuple(self._redirects),
                step_count=self._step_count,
                max_steps=self.config.max_steps,
                elapsed_seconds=elapsed,
                timeout_seconds=self.config.timeout_seconds,
                observation_mode=self._observation_mode,
                status_detail=self._status_detail,
                stop_reason=self._stop_reason,
                last_disclosure=self._last_disclosure,
                pending_confirm_reason=self._pending_confirm_reason,
                pending_confirm_action=self._pending_confirm_action,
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
            logger.debug("Skydive snapshot callback error (%s)", type(exc).__name__)

    def _set_state(
        self,
        state: SkydiveState,
        detail: str = "",
        *,
        highlight_rect: tuple[int, int, int, int] | None = None,
        highlight_label: str = "",
        clear_highlight: bool = False,
    ) -> None:
        with self._lock:
            if self._stop_event.is_set() and state not in {
                SkydiveState.STOPPED,
                SkydiveState.ERROR,
                SkydiveState.COMPLETED,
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

    def start(self, goal: str, *, blocking: bool = False) -> bool:
        """Start a new Skydive v1 task strictly inside a new blank Notepad tab."""
        clean_goal = (goal or "").strip()
        if not clean_goal:
            return False
        if self.is_running:
            self.stop(reason="superseded")
            if self._worker_thread is not None and self._worker_thread.is_alive():
                self._worker_thread.join(timeout=1.5)

        sid = uuid.uuid4().hex[:12]
        self._action_log = SkydiveActionLog(self.config.logs_dir, session_id=sid)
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
            self._status_detail = "Opening a new blank Notepad tab..."
            self._observation_mode = "uia"
            self._last_disclosure = None
            self._pending_confirm_reason = ""
            self._pending_confirm_action = ""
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
            self._state = SkydiveState.OBSERVING

        self._action_log.append(
            step_no=0,
            phase="start",
            action="focus_app",
            policy_outcome="allow",
            policy_reason="session_started",
        )
        self._emit_snapshot()

        if blocking:
            self._run_session()
            return True

        self._worker_thread = threading.Thread(
            target=self._run_session,
            name="olirm-skydive-worker",
            daemon=True,
        )
        self._worker_thread.start()
        return True

    def stop(self, reason: str = "user_stopped") -> None:
        """Immediately halt the active Skydive session (safe from hotkey or UI thread)."""
        clean_reason = (reason or "user_stopped").strip()
        self._stop_event.set()
        self._pause_event.clear()
        self._confirm_value = False
        self._confirm_event.set()
        with self._lock:
            if not self._stop_reason:
                self._stop_reason = clean_reason
            was_running = self._state in {
                SkydiveState.OBSERVING,
                SkydiveState.PLANNING,
                SkydiveState.WAITING_CONFIRMATION,
                SkydiveState.ACTING,
                SkydiveState.VERIFYING,
                SkydiveState.PAUSED,
            }
            if was_running:
                self._state = SkydiveState.STOPPED
                self._status_detail = f"Stopped ({clean_reason})"
                self._pending_confirm_reason = ""
                self._pending_confirm_action = ""
                self._highlight_rect = None
                self._highlight_label = ""
        if was_running and self._action_log is not None:
            self._action_log.append(
                step_no=self._step_count,
                phase="stop",
                stop_reason=clean_reason,
                result_ok=False,
            )
        self._emit_snapshot()

    def pause(self) -> None:
        if not self.is_running:
            return
        self._pause_event.set()
        self._set_state(SkydiveState.PAUSED, "Paused — click Resume or send a Redirect", clear_highlight=True)
        if self._action_log is not None:
            self._action_log.append(step_no=self._step_count, phase="pause")

    def resume(self) -> None:
        if not self._pause_event.is_set():
            return
        self._pause_event.clear()
        self._set_state(SkydiveState.OBSERVING, "Resuming...")
        if self._action_log is not None:
            self._action_log.append(step_no=self._step_count, phase="resume")

    def redirect(self, instruction: str) -> bool:
        """Interrupt active step/wait and redirect the session with a trusted new user instruction."""
        clean = (instruction or "").strip()
        if not clean or not self.is_running:
            return False
        with self._lock:
            self._redirects.append(clean)
            self._pending_confirm_reason = ""
            self._pending_confirm_action = ""
        self._redirect_event.set()
        self._pause_event.clear()
        self._confirm_value = False
        self._confirm_event.set()
        if self._action_log is not None:
            self._action_log.append(
                step_no=self._step_count,
                phase="redirect",
                typed_chars=len(clean),
                policy_outcome="allow",
                policy_reason="user_redirect_received",
            )
        self._set_state(SkydiveState.OBSERVING, "Redirect received — re-observing Notepad...", clear_highlight=True)
        return True

    def resolve_confirmation(self, approved: bool) -> None:
        """Approve or deny a pending policy confirmation prompt from UI or voice."""
        self._confirm_value = bool(approved)
        self._confirm_event.set()

    def _check_limits(self) -> str | None:
        if self._stop_event.is_set():
            return self._stop_reason or "user_stopped"
        if self._started_monotonic > 0:
            elapsed = time.monotonic() - self._started_monotonic
            if elapsed >= self.config.timeout_seconds:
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
                    overlays = set(self._overlay_hwnds)
                    state = self._state
                if locked_pid and state not in {SkydiveState.IDLE, SkydiveState.COMPLETED, SkydiveState.STOPPED, SkydiveState.ERROR}:
                    fg = self.backend.get_foreground_info()
                    if fg.hwnd and fg.hwnd not in overlays:
                        proc_ok = fg.process_name.lower() in {"notepad", "notepad.exe"}
                        if not proc_ok or fg.pid != locked_pid:
                            logger.warning("Skydive focus-loss watchdog triggered stop (proc_ok=%s)", proc_ok)
                            self.stop(reason="focus_lost")
                            return
                self._stop_event.wait(self.config.focus_poll_interval_seconds)

        self._watchdog_thread = threading.Thread(
            target=_watch,
            name="olirm-skydive-focus-watch",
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
        self._set_state(SkydiveState.WAITING_CONFIRMATION, f"Confirm: {reason}")

        voice_done = threading.Event()
        voice_cancel = threading.Event()
        if self._on_confirm_voice is not None:
            def _ask_voice() -> None:
                try:
                    ans = self._on_confirm_voice(reason, voice_cancel)
                    if ans is not None and not self._confirm_event.is_set():
                        self._confirm_value = bool(ans)
                        self._confirm_event.set()
                finally:
                    voice_done.set()

            threading.Thread(target=_ask_voice, name="olirm-skydive-voice-confirm", daemon=True).start()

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
                logger.warning("Skydive session error (%s)", type(exc).__name__)
                if self._action_log is not None:
                    self._action_log.append(
                        step_no=self._step_count,
                        phase="error",
                        error_code=type(exc).__name__,
                        result_ok=False,
                    )
                self._set_state(
                    SkydiveState.ERROR,
                    f"Stopped due to error: {type(exc).__name__}",
                    clear_highlight=True,
                )
        finally:
            self._stop_event.set()
            try:
                loop.close()
            except Exception:
                pass

    async def _session_loop(self) -> None:
        log = self._action_log
        assert log is not None

        # 1. Open and strictly lock a brand-new blank Notepad tab
        ok, hwnd, pid, tab_name, err = self.backend.open_fresh_blank_notepad_tab()
        if not ok or not pid or not hwnd:
            reason = err or "Unable to open a new blank Notepad tab."
            log.append(
                step_no=0,
                phase="lock_tab",
                action="focus_app",
                policy_outcome="block",
                policy_reason="blank_tab_unverified",
                result_ok=False,
                error_code="blank_tab_unverified",
            )
            self._set_state(SkydiveState.ERROR, reason, clear_highlight=True)
            return

        with self._lock:
            self._locked_hwnd = hwnd
            self._locked_pid = pid
            self._locked_tab_name = tab_name
            self._locked_tab_rid = str(getattr(self.backend, "last_locked_tab_rid", "") or "")

        log.append(
            step_no=0,
            phase="lock_tab",
            action="focus_app",
            window_context=WindowContextKind.NOTEPAD_EDITOR.value,
            policy_outcome="allow",
            policy_reason="locked_new_blank_tab",
            result_ok=True,
        )
        self._start_focus_watchdog()

        last_summary = "Opened and locked a fresh blank Notepad tab."
        use_screenshot_fallback_next = False
        save_dir = self.config.save_dir
        save_dir_name = save_dir.name or "skydive_test_saves"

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

            # 2. OBSERVE (UIA first!)
            with self._lock:
                step_no = self._step_count + 1
                self._step_count = step_no
            self._set_state(SkydiveState.OBSERVING, f"Step {step_no}/{self.config.max_steps}: Observing Notepad via UIA...")

            obs = self.backend.observe_uia(
                locked_pid=self._locked_pid,
                locked_hwnd=self._locked_hwnd,
                locked_tab_name=self._locked_tab_name,
                allowed_saved_basenames=self._allowed_saved_basenames,
                allowed_unsaved_labels=self._allowed_unsaved_labels,
                locked_tab_rid=self._locked_tab_rid,
            )
            if self._stop_event.is_set():
                return
            if self._redirect_event.is_set():
                continue
            if obs.error == "tab_changed":
                log.append(
                    step_no=step_no,
                    phase="observe",
                    observation_mode="uia",
                    window_context=WindowContextKind.FOREIGN_OR_UNKNOWN.value,
                    policy_outcome="block",
                    policy_reason="tab_changed_away_from_locked_blank_tab",
                    result_ok=False,
                    stop_reason="tab_changed",
                )
                self.stop(reason="tab_changed")
                return

            if obs.window_context == WindowContextKind.FOREIGN_OR_UNKNOWN:
                log.append(
                    step_no=step_no,
                    phase="observe",
                    observation_mode="uia",
                    window_context=obs.window_context.value,
                    policy_outcome="block",
                    policy_reason="focus_lost_or_foreign_window",
                    result_ok=False,
                    stop_reason="focus_lost",
                )
                self.stop(reason="focus_lost")
                return

            # Trigger window-cropped in-memory screenshot fallback ONLY when UIA is empty or explicitly requested
            if (use_screenshot_fallback_next or not obs.controls) and self._locked_pid:
                shot = self.backend.capture_window_screenshot_fallback(
                    hwnd=obs.hwnd or (self._locked_hwnd or 0),
                    window_rect=obs.window_rect,
                    locked_pid=self._locked_pid,
                )
                if shot:
                    obs.screenshot_bytes = shot
                    obs.observation_mode = "screenshot_fallback"
                use_screenshot_fallback_next = False

            with self._lock:
                self._observation_mode = obs.observation_mode

            # 3. PLAN (strictly Gemini-only, with overlay payload disclosure!)
            self._set_state(
                SkydiveState.PLANNING,
                f"Step {step_no}/{self.config.max_steps}: Planning via Gemini ({'Screenshot Fallback' if obs.observation_mode == 'screenshot_fallback' else 'UIA'})...",
            )
            with self._lock:
                goal_copy = self._goal
                redirects_copy = list(self._redirects)

            t0 = time.monotonic()
            proposal, disclosure, inj_warnings = await self.planner.plan_next_step(
                user_goal=goal_copy,
                user_redirects=redirects_copy,
                obs=obs,
                save_dir_name=save_dir_name,
                step_no=step_no,
                max_steps=self.config.max_steps,
                last_action_summary=last_summary,
                on_disclosure=self._on_disclosure,
            )
            plan_ms = int((time.monotonic() - t0) * 1000)

            if self._stop_event.is_set():
                return
            if self._redirect_event.is_set():
                continue

            # 4. POLICY CHECK (fail-closed structural check)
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
                last_shortcut=self._last_shortcut,
                confirmed=False,
            )

            base_log_fields: dict[str, Any] = {
                "step_no": step_no,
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

            # Handle confirmation gate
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
                    log.append(
                        **base_log_fields,
                        phase="confirm_denied",
                        user_confirmed=False,
                        result_ok=False,
                    )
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
                # Re-evaluate with confirmed=True to ensure no hard-block can ever be bypassed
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
                    last_shortcut=self._last_shortcut,
                    confirmed=True,
                )
                if decision.outcome != PolicyOutcome.ALLOW:
                    log.append(
                        **base_log_fields,
                        phase="policy_block_after_confirm",
                        user_confirmed=True,
                        result_ok=False,
                    )
                    continue

            # 5. ACT
            action_enum = AllowedAction(proposal.action)
            if action_enum == AllowedAction.FINISH:
                summary = str(proposal.params.get("summary") or "Task completed.")[:200]
                log.append(**base_log_fields, phase="finish", result_ok=True, user_confirmed=user_confirmed)
                self._record_step(
                    step_no=step_no,
                    action="finish",
                    label="Done",
                    status="ok",
                    observation_mode=obs.observation_mode,
                    detail=summary,
                )
                self._set_state(SkydiveState.COMPLETED, summary, clear_highlight=True)
                return

            if action_enum == AllowedAction.ASK_USER:
                q = str(proposal.params.get("question") or "Please clarify how to proceed.")[:200]
                log.append(**base_log_fields, phase="ask_user", result_ok=True)
                self._record_step(
                    step_no=step_no,
                    action="ask_user",
                    label="Waiting for input",
                    status="waiting",
                    observation_mode=obs.observation_mode,
                    detail=q,
                )
                self._set_state(SkydiveState.PAUSED, f"Question: {q}", clear_highlight=True)
                self._pause_event.set()
                last_summary = "Asked user for clarification."
                continue

            if action_enum == AllowedAction.OBSERVE_UIA:
                log.append(**base_log_fields, phase="observe_uia", result_ok=True)
                self._record_step(step_no=step_no, action="observe_uia", label="Observed UIA", status="ok")
                last_summary = "Refreshed UIA observation."
                continue

            if action_enum == AllowedAction.OBSERVE_SCREENSHOT_FALLBACK:
                use_screenshot_fallback_next = True
                log.append(**base_log_fields, phase="request_screenshot_fallback", result_ok=True)
                self._record_step(
                    step_no=step_no,
                    action="observe_screenshot_fallback",
                    label="Screenshot fallback queued",
                    status="ok",
                    observation_mode="screenshot_fallback",
                )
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

            ok_exec, exec_summary, extra_log = self._execute_action(action_enum, proposal, obs, decision, step_no)
            log.append(
                **base_log_fields,
                **extra_log,
                phase="execute",
                user_confirmed=user_confirmed,
                result_ok=ok_exec,
            )
            self._record_step(
                step_no=step_no,
                action=action_enum.value,
                label=exec_summary,
                status="ok" if ok_exec else "error",
                observation_mode=obs.observation_mode,
            )
            last_summary = exec_summary

            if not ok_exec and exec_summary in {"focus_lost", "tab_changed", "type_verification_failed"}:
                if exec_summary == "type_verification_failed":
                    self.stop(reason="type_verification_failed")
                    self._set_state(
                        SkydiveState.STOPPED,
                        "Stopped: Typed text could not be verified in Notepad (content mismatch or unreadable field).",
                        clear_highlight=True,
                    )
                else:
                    self.stop(reason=exec_summary)
                return

            if proposal.needs_screenshot_fallback:
                use_screenshot_fallback_next = True

            if self._stop_event.is_set():
                return

            self._set_state(SkydiveState.VERIFYING, f"Step {step_no}: Verifying...", clear_highlight=True)
            self._stop_event.wait(0.15)

    def _execute_action(
        self,
        action: AllowedAction,
        proposal: StepProposal,
        obs: ScreenObservation,
        decision: Any,
        step_no: int,
    ) -> tuple[bool, str, dict[str, Any]]:
        assert self._locked_pid is not None and self._locked_hwnd is not None
        extra: dict[str, Any] = {}

        if action == AllowedAction.CLICK_CONTROL:
            cid = proposal.params.get("control_id")
            if cid is not None:
                ctrl = next((c for c in obs.controls if c.id == int(cid)), None)
                if ctrl is None:
                    return (False, "Control missing", {"error_code": "missing_control"})
                extra["control_id"] = ctrl.id
                extra["control_type"] = ctrl.control_type
                self._set_state(
                    SkydiveState.ACTING,
                    f"Step {step_no}: Clicking #{ctrl.id} ({ctrl.control_type})",
                    highlight_rect=ctrl.rect,
                    highlight_label=f"#{ctrl.id} {ctrl.control_type}",
                )
                cx, cy = ctrl.center
            else:
                cx = int(proposal.params.get("x") or 0)
                cy = int(proposal.params.get("y") or 0)
                self._set_state(
                    SkydiveState.ACTING,
                    f"Step {step_no}: Visual fallback click",
                    highlight_rect=(cx - 18, cy - 18, cx + 18, cy + 18),
                    highlight_label="Click",
                )
            ok, err = self.backend.execute_click(cx, cy)
            if ok and decision.safe_save_path:
                save_name = Path(decision.safe_save_path).name
                self._allowed_saved_basenames.add(save_name)
                extra["save_target_relpath"] = save_name
            return (ok, "Clicked control" if ok else f"Click failed: {err}", {} if ok else {"error_code": err})

        if action == AllowedAction.TYPE_TEXT:
            text = str(proposal.params.get("text") or "")
            if decision.safe_save_path:
                # Ensure dedicated test save folder exists & type canonical resolved path
                save_path = Path(decision.safe_save_path)
                save_path.parent.mkdir(parents=True, exist_ok=True)
                text_to_type = str(save_path)
                extra["save_target_relpath"] = save_path.name
                self._allowed_saved_basenames.add(save_path.name)
            else:
                text_to_type = text

            # Fail-closed re-verification milliseconds before typing
            ok_v, v_err, fe = self.backend.verify_before_type(
                locked_pid=self._locked_pid,
                locked_hwnd=self._locked_hwnd,
            )
            if not ok_v:
                extra["error_code"] = v_err
                if v_err in {"pid_mismatch", "foreign_process"}:
                    return (False, "focus_lost", extra)
                return (False, "Blocked before typing (focus/password check)", extra)

            if fe is not None:
                extra["control_type"] = fe.control_type
                self._set_state(
                    SkydiveState.ACTING,
                    f"Step {step_no}: Typing {len(text_to_type)} chars",
                    highlight_rect=fe.rect if fe.width > 0 else None,
                    highlight_label=f"Type ({len(text_to_type)} chars)",
                )
            append_mode = obs.window_context == WindowContextKind.NOTEPAD_EDITOR
            before_norm = ""
            if append_mode:
                ok_pre, pre_raw, pre_err = self.backend.read_focused_text(
                    locked_pid=self._locked_pid,
                    locked_hwnd=self._locked_hwnd,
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
            )
            extra["typed_chars"] = typed
            if not ok:
                extra["error_code"] = err
                return (False, err if err in {"focus_lost", "stopped"} else f"Type failed: {err}", extra)

            # Mandatory fail-closed post-type readback verification (NEVER log screen/typed text!)
            self._stop_event.wait(0.15)
            ok_read, actual_raw, read_err = self.backend.read_focused_text(
                locked_pid=self._locked_pid,
                locked_hwnd=self._locked_hwnd,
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
            if append_mode:
                # Windows 11 Notepad renames an unsaved blank tab to the first typed line.
                # Track ONLY the verified first line we ourselves typed (never logged!).
                unsaved_label = unsaved_tab_title_from_text(actual_norm)
                if unsaved_label:
                    with self._lock:
                        self._allowed_unsaved_labels.add(unsaved_label)
            return (True, f"Typed & verified {typed} chars", extra)

        if action == AllowedAction.PRESS_SHORTCUT:
            sc = normalize_shortcut(str(proposal.params.get("keys") or ""))
            extra["shortcut"] = sc
            fg_now = self.backend.get_foreground_info()
            if (
                fg_now.process_name.lower() not in {"notepad", "notepad.exe"}
                or fg_now.pid != self._locked_pid
            ):
                extra["error_code"] = "focus_lost"
                return (False, "focus_lost", extra)
            self._set_state(SkydiveState.ACTING, f"Step {step_no}: Shortcut {sc.upper()}")
            ok, err = self.backend.execute_shortcut(sc)
            if ok:
                self._last_shortcut = sc
                if decision.safe_save_path:
                    save_name = Path(decision.safe_save_path).name
                    self._allowed_saved_basenames.add(save_name)
                    extra["save_target_relpath"] = save_name
            else:
                extra["error_code"] = err
            return (ok, f"Pressed {sc.upper()}" if ok else f"Shortcut failed: {err}", extra)

        if action == AllowedAction.SCROLL:
            direction = str(proposal.params.get("direction") or "down").lower()
            amount = max(1, min(10, int(proposal.params.get("amount") or 4)))
            self._set_state(SkydiveState.ACTING, f"Step {step_no}: Scrolling {direction}")
            ok, err = self.backend.execute_scroll(direction, amount)
            return (ok, f"Scrolled {direction}" if ok else f"Scroll failed: {err}", {} if ok else {"error_code": err})

        return (False, "Unsupported action", {"error_code": "unsupported"})
