"""On-screen PyQt6 Olirm Control overlay card + click-through UIA target highlight box."""

from __future__ import annotations

import ctypes
import json
import sys
from typing import Callable

from PyQt6.QtCore import QRect, Qt, QTimer, pyqtSignal
from PyQt6.QtGui import QColor, QFont, QPainter, QPainterPath, QPen
from PyQt6.QtWidgets import (
    QApplication,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QPlainTextEdit,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from core.control.models import ControlSnapshot, ControlState

_WDA_EXCLUDEFROMCAPTURE = 0x00000011


def _exclude_from_capture(widget: QWidget) -> None:
    """Ask Windows DWM to exclude overlay windows from screenshot fallback captures."""
    if sys.platform != "win32":
        return
    try:
        hwnd = int(widget.winId())
        ctypes.windll.user32.SetWindowDisplayAffinity(
            ctypes.c_void_p(hwnd),
            ctypes.c_uint(_WDA_EXCLUDEFROMCAPTURE),
        )
    except Exception:
        pass


class ControlHighlightOverlay(QWidget):
    """Click-through glowing rectangle outlining the active UIA target control."""

    def __init__(self) -> None:
        super().__init__()
        self._label = ""
        self._accent = QColor("#22D3EE")
        self.setWindowTitle("Olirm Control Highlight")
        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
            | Qt.WindowType.WindowDoesNotAcceptFocus
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents, True)
        self.setAttribute(Qt.WidgetAttribute.WA_ShowWithoutActivating, True)

    def show_rect(self, rect: tuple[int, int, int, int] | None, label: str = "") -> None:
        if not rect:
            self.hide()
            return
        l, t, r, b = rect
        if r <= l or b <= t:
            self.hide()
            return
        pad = 6
        top_label_h = 24 if label else 0
        self._label = label
        self.setGeometry(QRect(l - pad, t - pad - top_label_h, (r - l) + pad * 2, (b - t) + pad * 2 + top_label_h))
        self.show()
        _exclude_from_capture(self)
        self.raise_()
        self.update()

    def paintEvent(self, event: object) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        top_offset = 24 if self._label else 0
        box = self.rect().adjusted(3, 3 + top_offset, -3, -3)

        pen = QPen(self._accent, 2.6)
        painter.setPen(pen)
        painter.setBrush(QColor(34, 211, 238, 22))
        painter.drawRoundedRect(box, 8, 8)

        if self._label:
            badge_rect = QRect(3, 2, min(self.width() - 6, max(80, len(self._label) * 7 + 16)), 20)
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(QColor(15, 23, 42, 235))
            painter.drawRoundedRect(badge_rect, 6, 6)
            painter.setPen(QColor("#E0F2FE"))
            painter.setFont(QFont("Segoe UI", 9, QFont.Weight.Bold))
            painter.drawText(badge_rect, Qt.AlignmentFlag.AlignCenter, self._label)


class ControlOverlayCard(QWidget):
    """Floating dark glassmorphic step, Gemini disclosure, redirect & stop overlay."""

    snapshot_signal = pyqtSignal(object)

    def __init__(
        self,
        *,
        on_start: Callable[[str], None],
        on_redirect: Callable[[str], None],
        on_stop: Callable[[], None],
        on_pause_toggle: Callable[[], None],
        on_confirm: Callable[[bool], None],
        on_mic: Callable[[], None],
        on_register_hwnd: Callable[[int], None] | None = None,
        stop_hotkey_label: str = "Ctrl+Shift+X",
    ) -> None:
        super().__init__()
        self._on_start = on_start
        self._on_redirect = on_redirect
        self._on_stop = on_stop
        self._on_pause_toggle = on_pause_toggle
        self._on_confirm = on_confirm
        self._on_mic = on_mic
        self._on_register_hwnd = on_register_hwnd
        self._stop_hotkey_label = stop_hotkey_label
        self._drag_pos = None
        self._running = False
        self._paused = False
        self._highlight = ControlHighlightOverlay()

        self.setWindowTitle("Olirm Control")
        self.setWindowFlags(
            Qt.WindowType.FramelessWindowHint
            | Qt.WindowType.WindowStaysOnTopHint
            | Qt.WindowType.Tool
        )
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setFixedWidth(400)
        self.setMaximumHeight(640)

        self._build_ui()
        self._position_top_right()
        self.snapshot_signal.connect(self._apply_snapshot)

        self._timer = QTimer(self)
        self._timer.timeout.connect(self._refresh_window_affinity)
        self._timer.setSingleShot(True)

        self._last_snap: ControlSnapshot | None = None
        self._tick_anchor_mono: float = 0.0
        self._tick_timer = QTimer(self)
        self._tick_timer.setInterval(1000)
        self._tick_timer.timeout.connect(self._update_live_meta_label)

    def showEvent(self, event: object) -> None:
        super().showEvent(event)
        _exclude_from_capture(self)
        if self._on_register_hwnd is not None:
            try:
                self._on_register_hwnd(int(self.winId()))
                self._on_register_hwnd(int(self._highlight.winId()))
            except Exception:
                pass

    def _refresh_window_affinity(self) -> None:
        _exclude_from_capture(self)

    def _position_top_right(self) -> None:
        screen = QApplication.primaryScreen()
        if screen is None:
            return
        geo = screen.availableGeometry()
        self.adjustSize()
        self.move(geo.x() + geo.width() - self.width() - 20, geo.y() + 24)

    def _build_ui(self) -> None:
        root = QVBoxLayout(self)
        root.setContentsMargins(14, 12, 14, 12)
        root.setSpacing(8)

        # Header row
        hdr = QHBoxLayout()
        hdr.setSpacing(6)
        self.badge = QLabel("OLIRM CONTROL • STAGE 1")
        self.badge.setStyleSheet(
            "color: #38BDF8; font-family: 'Segoe UI'; font-size: 10px; font-weight: 800; "
            "background: rgba(56,189,248,28); border: 1px solid rgba(56,189,248,90); "
            "border-radius: 8px; padding: 3px 8px;"
        )
        self.mode_pill = QLabel("UIA")
        self.mode_pill.setStyleSheet(
            "color: #34D399; font-family: 'Segoe UI'; font-size: 10px; font-weight: 700; "
            "background: rgba(52,211,153,24); border: 1px solid rgba(52,211,153,80); "
            "border-radius: 8px; padding: 3px 7px;"
        )
        self.meta_lbl = QLabel("0/12 • 0s/90s • Gemini 0s")
        self.meta_lbl.setStyleSheet("color: #CBD5E1; font-family: 'Segoe UI'; font-size: 10px; font-weight: 600;")
        hdr.addWidget(self.badge)
        hdr.addWidget(self.mode_pill)
        hdr.addStretch(1)
        hdr.addWidget(self.meta_lbl)
        root.addLayout(hdr)

        # Status line
        self.status_lbl = QLabel("Ready — describe a task (Notepad, Calculator, Paint).")
        self.status_lbl.setWordWrap(True)
        self.status_lbl.setStyleSheet("color: #F8FAFC; font-family: 'Segoe UI'; font-size: 12px; font-weight: 600;")
        root.addWidget(self.status_lbl)

        # Gemini-only payload disclosure box (Change #1)
        self.disclosure_frame = QFrame()
        self.disclosure_frame.setStyleSheet(
            "QFrame { background: rgba(30,41,59,200); border: 1px solid rgba(148,163,184,70); border-radius: 8px; }"
        )
        dlay = QVBoxLayout(self.disclosure_frame)
        dlay.setContentsMargins(8, 6, 8, 6)
        dlay.setSpacing(2)
        dtitle = QLabel("SENT TO GEMINI (NO FALLBACK PROVIDERS)")
        dtitle.setStyleSheet("color: #93C5FD; font-family: 'Segoe UI'; font-size: 9px; font-weight: 800; border: none;")
        self.disclosure_lbl = QLabel("Nothing sent yet.")
        self.disclosure_lbl.setWordWrap(True)
        self.disclosure_lbl.setStyleSheet("color: #E2E8F0; font-family: 'Segoe UI'; font-size: 10px; border: none;")
        dlay.addWidget(dtitle)
        dlay.addWidget(self.disclosure_lbl)
        root.addWidget(self.disclosure_frame)

        # Step feed
        self.steps_box = QPlainTextEdit()
        self.steps_box.setReadOnly(True)
        self.steps_box.setMaximumHeight(120)
        self.steps_box.setPlaceholderText("Live step-by-step progress will appear here...")
        self.steps_box.setStyleSheet(
            "QPlainTextEdit { background: rgba(2,6,23,190); color: #CBD5E1; "
            "border: 1px solid rgba(51,65,85,180); border-radius: 8px; "
            "font-family: 'Consolas', monospace; font-size: 11px; padding: 6px; }"
        )
        root.addWidget(self.steps_box)

        # Confirmation bar (shown only on ASK_USER)
        self.confirm_frame = QFrame()
        self.confirm_frame.setVisible(False)
        self.confirm_frame.setStyleSheet(
            "QFrame { background: rgba(127,29,29,180); border: 1px solid rgba(251,113,133,190); border-radius: 8px; }"
        )
        clay = QVBoxLayout(self.confirm_frame)
        clay.setContentsMargins(8, 6, 8, 6)
        clay.setSpacing(6)
        self.confirm_lbl = QLabel("Confirmation required.")
        self.confirm_lbl.setWordWrap(True)
        self.confirm_lbl.setStyleSheet("color: #FFE4E6; font-family: 'Segoe UI'; font-size: 11px; font-weight: 600; border: none;")
        crow = QHBoxLayout()
        btn_yes = QPushButton("Approve")
        btn_yes.clicked.connect(lambda: self._on_confirm(True))
        btn_yes.setStyleSheet("background: #10B981; color: white; border: none; border-radius: 6px; padding: 4px 12px; font-weight: 700;")
        btn_no = QPushButton("Deny")
        btn_no.clicked.connect(lambda: self._on_confirm(False))
        btn_no.setStyleSheet("background: #EF4444; color: white; border: none; border-radius: 6px; padding: 4px 12px; font-weight: 700;")
        crow.addStretch(1)
        crow.addWidget(btn_yes)
        crow.addWidget(btn_no)
        clay.addWidget(self.confirm_lbl)
        clay.addLayout(crow)
        root.addWidget(self.confirm_frame)

        # Start / Redirect input row
        in_row = QHBoxLayout()
        in_row.setSpacing(6)
        self.input_edit = QLineEdit()
        self.input_edit.setPlaceholderText("Enter task or live redirect...")
        self.input_edit.returnPressed.connect(self._handle_submit)
        self.input_edit.setStyleSheet(
            "QLineEdit { background: rgba(15,23,42,230); color: #F8FAFC; "
            "border: 1px solid rgba(56,189,248,120); border-radius: 8px; padding: 6px 8px; "
            "font-family: 'Segoe UI'; font-size: 11px; }"
        )
        self.mic_btn = QPushButton("Mic")
        self.mic_btn.setToolTip("Speak task or redirect (Ctrl+Space)")
        self.mic_btn.clicked.connect(self._on_mic)
        self.mic_btn.setStyleSheet(
            "background: rgba(34,211,238,40); color: #E0F2FE; border: 1px solid rgba(34,211,238,130); "
            "border-radius: 8px; padding: 5px 9px; font-weight: 700; font-size: 11px;"
        )
        self.go_btn = QPushButton("Start")
        self.go_btn.clicked.connect(self._handle_submit)
        self.go_btn.setStyleSheet(
            "background: #0284C7; color: white; border: none; border-radius: 8px; padding: 6px 11px; font-weight: 700; font-size: 11px;"
        )
        in_row.addWidget(self.input_edit, 1)
        in_row.addWidget(self.mic_btn)
        in_row.addWidget(self.go_btn)
        root.addLayout(in_row)

        # Action log drawer (collapsed by default; contains ZERO screen text/screenshots)
        self.log_box = QPlainTextEdit()
        self.log_box.setReadOnly(True)
        self.log_box.setVisible(False)
        self.log_box.setMaximumHeight(110)
        self.log_box.setStyleSheet(
            "QPlainTextEdit { background: rgba(2,6,23,210); color: #94A3B8; "
            "border: 1px solid rgba(71,85,105,150); border-radius: 8px; "
            "font-family: 'Consolas', monospace; font-size: 10px; padding: 5px; }"
        )
        root.addWidget(self.log_box)

        # Footer controls
        ft = QHBoxLayout()
        ft.setSpacing(6)
        self.pause_btn = QPushButton("Pause")
        self.pause_btn.clicked.connect(self._on_pause_toggle)
        self.pause_btn.setStyleSheet(
            "background: rgba(51,65,85,200); color: #E2E8F0; border: 1px solid rgba(100,116,139,140); "
            "border-radius: 8px; padding: 5px 10px; font-weight: 600; font-size: 11px;"
        )
        self.log_btn = QPushButton("Log")
        self.log_btn.clicked.connect(self._toggle_log)
        self.log_btn.setStyleSheet(self.pause_btn.styleSheet())
        self.close_btn = QPushButton("Hide")
        self.close_btn.clicked.connect(self._hide_all)
        self.close_btn.setStyleSheet(self.pause_btn.styleSheet())
        self.stop_btn = QPushButton(f"STOP ({self._stop_hotkey_label})")
        self.stop_btn.clicked.connect(self._on_stop)
        self.stop_btn.setStyleSheet(
            "background: #DC2626; color: white; border: 1px solid #FCA5A5; "
            "border-radius: 8px; padding: 5px 12px; font-weight: 800; font-size: 11px;"
        )
        ft.addWidget(self.pause_btn)
        ft.addWidget(self.log_btn)
        ft.addWidget(self.close_btn)
        ft.addStretch(1)
        ft.addWidget(self.stop_btn)
        root.addLayout(ft)

    def _handle_submit(self) -> None:
        text = (self.input_edit.text() or "").strip()
        if not text:
            return
        self.input_edit.clear()
        if self._running:
            self._on_redirect(text)
        else:
            self._on_start(text)

    def _toggle_log(self) -> None:
        self.log_box.setVisible(not self.log_box.isVisible())
        self.adjustSize()

    def _hide_all(self) -> None:
        self._tick_timer.stop()
        self._highlight.hide()
        self.hide()

    def _update_live_meta_label(self) -> None:
        snap = self._last_snap
        if snap is None:
            return
        import time as _time

        extra = max(0.0, _time.monotonic() - self._tick_anchor_mono) if (self._running and self._tick_anchor_mono > 0) else 0.0
        elapsed = snap.elapsed_seconds + extra
        gem_wait = snap.gemini_wait_seconds + (extra if snap.state == ControlState.PLANNING else 0.0)
        self.meta_lbl.setText(
            f"{snap.step_count}/{snap.max_steps} • {int(elapsed)}s/{int(snap.timeout_seconds)}s • Gemini {int(round(gem_wait))}s"
        )

    def emit_snapshot_threadsafe(self, snapshot: ControlSnapshot) -> None:
        self.snapshot_signal.emit(snapshot)

    def _apply_snapshot(self, snap: ControlSnapshot) -> None:
        import time as _time

        self._last_snap = snap
        self._tick_anchor_mono = _time.monotonic()
        self._running = snap.state in {
            ControlState.OBSERVING,
            ControlState.PLANNING,
            ControlState.WAITING_CONFIRMATION,
            ControlState.HANDOFF_USER,
            ControlState.ACTING,
            ControlState.VERIFYING,
            ControlState.PAUSED,
        }
        if self._running:
            if not self._tick_timer.isActive():
                self._tick_timer.start()
        else:
            self._tick_timer.stop()
        self._paused = snap.state in {ControlState.PAUSED, ControlState.HANDOFF_USER}
        app_label = (snap.active_app_key or "Notepad / Calc / Paint").upper()
        self.badge.setText(f"OLIRM CONTROL • {app_label}")
        self.go_btn.setText("Redirect" if self._running else "Start")
        self.pause_btn.setText("Resume" if self._paused else "Pause")
        self.meta_lbl.setText(
            f"{snap.step_count}/{snap.max_steps} • {int(snap.elapsed_seconds)}s/{int(snap.timeout_seconds)}s • Gemini {int(round(snap.gemini_wait_seconds))}s"
        )
        if snap.observation_mode == "screenshot_fallback":
            self.mode_pill.setText("SCREENSHOT FALLBACK")
            self.mode_pill.setStyleSheet(
                "color: #FBBF24; font-family: 'Segoe UI'; font-size: 9px; font-weight: 800; "
                "background: rgba(245,158,11,30); border: 1px solid rgba(245,158,11,120); "
                "border-radius: 8px; padding: 3px 6px;"
            )
        else:
            self.mode_pill.setText("UIA")
            self.mode_pill.setStyleSheet(
                "color: #34D399; font-family: 'Segoe UI'; font-size: 10px; font-weight: 700; "
                "background: rgba(52,211,153,24); border: 1px solid rgba(52,211,153,80); "
                "border-radius: 8px; padding: 3px 7px;"
            )

        self.status_lbl.setText(snap.status_detail or snap.state.value)
        if snap.last_disclosure is not None:
            self.disclosure_lbl.setText(snap.last_disclosure.summary_text)
        else:
            self.disclosure_lbl.setText("Nothing sent to Gemini yet (UIA-first, zero fallback providers).")

        show_confirm = snap.state == ControlState.WAITING_CONFIRMATION and bool(snap.pending_confirm_reason)
        self.confirm_frame.setVisible(show_confirm)
        if show_confirm:
            self.confirm_lbl.setText(snap.pending_confirm_reason)

        icon_map = {
            "ok": "✓",
            "running": "…",
            "waiting": "?",
            "handoff": "⇄",
            "blocked": "⊘",
            "stopped": "■",
            "error": "!",
        }
        lines = [
            f"{icon_map.get(s.status, '•')} [{s.step_no}] {s.label}"
            + (f" — {s.detail}" if s.detail else "")
            for s in snap.steps
        ]
        self.steps_box.setPlainText("\n".join(lines))
        self.steps_box.verticalScrollBar().setValue(self.steps_box.verticalScrollBar().maximum())

        if self.log_box.isVisible():
            log_lines = [json.dumps(e, ensure_ascii=False) for e in snap.log_entries[-25:]]
            self.log_box.setPlainText("\n".join(log_lines))

        self._highlight.show_rect(snap.highlight_rect, snap.highlight_label)
        self.adjustSize()

    def paintEvent(self, event: object) -> None:
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        rect = self.rect().adjusted(1, 1, -1, -1)
        path = QPainterPath()
        path.addRoundedRect(float(rect.x()), float(rect.y()), float(rect.width()), float(rect.height()), 14.0, 14.0)
        painter.fillPath(path, QColor(15, 23, 42, 238))
        painter.setPen(QPen(QColor(56, 189, 248, 130), 1.4))
        painter.drawPath(path)

    def mousePressEvent(self, event: object) -> None:
        if event.button() == Qt.MouseButton.LeftButton:
            self._drag_pos = event.globalPosition().toPoint() - self.frameGeometry().topLeft()
            event.accept()

    def mouseMoveEvent(self, event: object) -> None:
        if self._drag_pos is not None and event.buttons() & Qt.MouseButton.LeftButton:
            self.move(event.globalPosition().toPoint() - self._drag_pos)
            event.accept()

    def mouseReleaseEvent(self, event: object) -> None:
        self._drag_pos = None
