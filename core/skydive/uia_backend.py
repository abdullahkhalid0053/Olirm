"""Windows UI Automation-first Notepad backend with in-memory screenshot fallback."""

from __future__ import annotations

import ctypes
from dataclasses import dataclass
import json
import logging
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any, Iterable, Protocol

from core.skydive.models import ScreenObservation, UIAElementInfo, WindowContextKind
from core.skydive.policy import classify_window_context, is_allowed_tab_label, normalize_shortcut

logger = logging.getLogger("nuvos.skydive.uia")


@dataclass(frozen=True)
class ForegroundInfo:
    hwnd: int
    pid: int
    process_name: str
    window_class: str


class SkydiveBackend(Protocol):
    """Protocol implemented by WindowsNotepadBackend and unit-test mocks."""

    def get_foreground_info(self) -> ForegroundInfo: ...

    def open_fresh_blank_notepad_tab(self) -> tuple[bool, int, int, str, str]: ...

    def observe_uia(
        self,
        *,
        locked_pid: int | None,
        locked_hwnd: int | None,
        locked_tab_name: str,
        allowed_saved_basenames: Iterable[str],
    ) -> ScreenObservation: ...

    def verify_before_type(
        self, *, locked_pid: int, locked_hwnd: int
    ) -> tuple[bool, str, UIAElementInfo | None]: ...

    def capture_window_screenshot_fallback(
        self,
        *,
        hwnd: int,
        window_rect: tuple[int, int, int, int],
        locked_pid: int,
    ) -> bytes | None: ...

    def execute_click(self, x: int, y: int) -> tuple[bool, str]: ...

    def execute_type(
        self,
        text: str,
        *,
        locked_pid: int,
        stop_event: threading.Event,
        chunk_size: int = 8,
        chunk_delay: float = 0.02,
    ) -> tuple[bool, int, str]: ...

    def execute_shortcut(self, keys: str) -> tuple[bool, str]: ...

    def execute_scroll(self, direction: str, amount: int = 4) -> tuple[bool, str]: ...


# Hardened env-parameterized UIA script (NO string interpolation, NO other-tab reading).
_UIA_OBSERVE_PS = r"""
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class SkWin {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$lockedPid = 0
if ($env:OLIRM_LOCKED_PID) { [void][int]::TryParse($env:OLIRM_LOCKED_PID, [ref]$lockedPid) }
$checkOnly = ($env:OLIRM_MODE -eq 'verify_type')

$hwnd = [SkWin]::GetForegroundWindow()
if ($hwnd -eq [IntPtr]::Zero) {
    [PSCustomObject]@{ ok = $false; error = 'no_foreground_window' } | ConvertTo-Json -Compress
    exit 0
}
[uint32]$winPid = 0
[void][SkWin]::GetWindowThreadProcessId($hwnd, [ref]$winPid)
$procName = ''
try {
    $p = Get-Process -Id $winPid -ErrorAction SilentlyContinue
    if ($p) { $procName = [string]$p.ProcessName }
} catch {}
$clsSb = New-Object System.Text.StringBuilder 256
[void][SkWin]::GetClassNameW($hwnd, $clsSb, 256)
$winClass = $clsSb.ToString()

$rectObj = New-Object SkWin+RECT
[void][SkWin]::GetWindowRect($hwnd, [ref]$rectObj)
$winRect = @([int]$rectObj.Left, [int]$rectObj.Top, [int]$rectObj.Right, [int]$rectObj.Bottom)

$procLow = $procName.ToLowerInvariant()
if (($procLow -ne 'notepad') -and ($procLow -ne 'notepad.exe')) {
    [PSCustomObject]@{
        ok = $false; hwnd = [int64]$hwnd; pid = [int]$winPid
        process_name = $procName; window_class = $winClass; window_rect = $winRect
        error = 'foreign_process'
    } | ConvertTo-Json -Compress
    exit 0
}
if (($lockedPid -gt 0) -and ([int]$winPid -ne $lockedPid)) {
    [PSCustomObject]@{
        ok = $false; hwnd = [int64]$hwnd; pid = [int]$winPid
        process_name = $procName; window_class = $winClass; window_rect = $winRect
        error = 'pid_mismatch'
    } | ConvertTo-Json -Compress
    exit 0
}

function Convert-El([System.Windows.Automation.AutomationElement]$el, [int]$idVal) {
    if ($el -eq $null) { return $null }
    try {
        $ct = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''
        $nm = ($el.Current.Name -replace '\s+', ' ').Trim()
        $aid = [string]$el.Current.AutomationId
        $cls = [string]$el.Current.ClassName
        $pwd = [bool]$el.Current.IsPassword
        $br = $el.Current.BoundingRectangle
        $l = 0; $t = 0; $r = 0; $b = 0
        if (-not $br.IsEmpty -and $br.Width -gt 0 -and $br.Height -gt 0) {
            $l = [int]$br.Left; $t = [int]$br.Top
            $r = [int]($br.Left + $br.Width); $b = [int]($br.Top + $br.Height)
        }
        return [PSCustomObject]@{
            id = $idVal; name = $nm; control_type = $ct
            automation_id = $aid; class_name = $cls
            is_password = $pwd; rect = @($l, $t, $r, $b)
        }
    } catch { return $null }
}

$focusedEl = $null
try {
    $fe = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($fe -ne $null) { $focusedEl = Convert-El $fe 0 }
} catch {}

if ($checkOnly) {
    [PSCustomObject]@{
        ok = $true; hwnd = [int64]$hwnd; pid = [int]$winPid
        process_name = $procName; window_class = $winClass
        focused_element = $focusedEl
    } | ConvertTo-Json -Depth 5 -Compress
    exit 0
}

$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
$winTitle = ''
if ($root -ne $null) { $winTitle = [string]$root.Current.Name }

# Detect selected tab title on Windows 11 tabbed Notepad WITHOUT reading other tabs' documents.
$activeTab = ''
if ($root -ne $null) {
    try {
        $tabCond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::TabItem
        )
        $tabs = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tabCond)
        foreach ($ti in $tabs) {
            try {
                $selPat = $null
                if ($ti.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selPat)) {
                    if ($selPat.Current.IsSelected) {
                        $activeTab = ([string]$ti.Current.Name -replace '\s+', ' ').Trim()
                        break
                    }
                }
            } catch {}
        }
    } catch {}
}

# Early exit if caller passed allowed tab names and current tab does NOT match (never read other tabs!)
$allowedRaw = [string]$env:OLIRM_ALLOWED_TABS
if ($allowedRaw) {
    $allowedList = @($allowedRaw.Split('|') | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })
    $cand = if ($activeTab) { $activeTab } else { ($winTitle -replace '\s*[-\u2013\u2014]\s*Notepad\s*$', '') }
    $cand = ($cand -replace '\.\s*(Unmodified|Modified)\.?$', '')
    $candNorm = $cand.Trim().TrimStart('*').Trim().ToLowerInvariant()
    if ($allowedList.Count -gt 0 -and ($allowedList -notcontains $candNorm)) {
        [PSCustomObject]@{
            ok = $true; hwnd = [int64]$hwnd; pid = [int]$winPid
            process_name = $procName; window_class = $winClass; window_title = $winTitle
            active_tab_title = $activeTab; window_rect = $winRect
            focused_element = $focusedEl; controls = @()
            document_text_preview = ''; document_is_blank = $false
            tab_blocked = $true
        } | ConvertTo-Json -Depth 5 -Compress
        exit 0
    }
}

$controls = @()
$docPreview = ''
$docIsBlank = $false
$foundDoc = $false

if ($root -ne $null) {
    $wanted = @('Document','Edit','Button','CheckBox','RadioButton','ComboBox','ListItem','SplitButton')
    $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $idx = 1
    foreach ($el in $all) {
        if ($idx -gt 60) { break }
        try {
            if ($el.Current.IsOffscreen) { continue }
            $ct = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''
            if ($wanted -notcontains $ct) { continue }
            $converted = Convert-El $el $idx
            if ($converted -eq $null) { continue }
            if (($converted.rect[2] - $converted.rect[0]) -le 0 -or ($converted.rect[3] - $converted.rect[1]) -le 0) { continue }
            $controls += $converted
            $idx++
            if (-not $foundDoc -and ($ct -eq 'Document' -or ($ct -eq 'Edit' -and $converted.class_name -match 'RichEdit|Edit'))) {
                $foundDoc = $true
                $tp = $null
                if ($el.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp)) {
                    $rawDoc = [string]$tp.DocumentRange.GetText(1500)
                    $docIsBlank = ([string]::IsNullOrWhiteSpace($rawDoc))
                    $docPreview = $rawDoc
                } else {
                    $vp = $null
                    if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
                        $rawDoc = [string]$vp.Current.Value
                        if ($rawDoc.Length -gt 1500) { $rawDoc = $rawDoc.Substring(0, 1500) }
                        $docIsBlank = ([string]::IsNullOrWhiteSpace($rawDoc))
                        $docPreview = $rawDoc
                    }
                }
            }
        } catch {}
    }
}

[PSCustomObject]@{
    ok = $true; hwnd = [int64]$hwnd; pid = [int]$winPid
    process_name = $procName; window_class = $winClass; window_title = $winTitle
    active_tab_title = $activeTab; window_rect = $winRect
    focused_element = $focusedEl; controls = $controls
    document_text_preview = $docPreview; document_is_blank = $docIsBlank
    tab_blocked = $false
} | ConvertTo-Json -Depth 5 -Compress
"""

_CAPTURE_RECT_PS = r"""
Add-Type -AssemblyName System.Drawing
$x = [int]$env:OLIRM_CAPTURE_X
$y = [int]$env:OLIRM_CAPTURE_Y
$w = [int]$env:OLIRM_CAPTURE_W
$h = [int]$env:OLIRM_CAPTURE_H
$outPath = [string]$env:OLIRM_CAPTURE_PATH
$maxW = [int]$env:OLIRM_CAPTURE_MAX_WIDTH
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size($w, $h)))
if ($w -gt $maxW) {
    $newH = [int][Math]::Max(1, [Math]::Round($h * ($maxW / [double]$w)))
    $scaled = New-Object System.Drawing.Bitmap($bmp, $maxW, $newH)
    $scaled.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $scaled.Dispose()
} else {
    $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
}
$g.Dispose()
$bmp.Dispose()
"""


def _parse_uia_el(raw: Any) -> UIAElementInfo | None:
    if not isinstance(raw, dict):
        return None
    rect_raw = raw.get("rect") or [0, 0, 0, 0]
    if not isinstance(rect_raw, list) or len(rect_raw) != 4:
        rect_raw = [0, 0, 0, 0]
    return UIAElementInfo(
        id=int(raw.get("id") or 0),
        name=str(raw.get("name") or ""),
        control_type=str(raw.get("control_type") or ""),
        automation_id=str(raw.get("automation_id") or ""),
        class_name=str(raw.get("class_name") or ""),
        is_password=bool(raw.get("is_password", False)),
        rect=(int(rect_raw[0]), int(rect_raw[1]), int(rect_raw[2]), int(rect_raw[3])),
    )


class WindowsNotepadBackend:
    """Real Windows UI Automation + ctypes + pynput backend locked to Notepad."""

    def get_foreground_info(self) -> ForegroundInfo:
        if sys.platform != "win32":
            return ForegroundInfo(hwnd=0, pid=0, process_name="", window_class="")
        user32 = ctypes.windll.user32
        hwnd = int(user32.GetForegroundWindow() or 0)
        if not hwnd:
            return ForegroundInfo(hwnd=0, pid=0, process_name="", window_class="")
        pid_val = ctypes.c_ulong(0)
        user32.GetWindowThreadProcessId(ctypes.c_void_p(hwnd), ctypes.byref(pid_val))
        pid = int(pid_val.value or 0)
        cls_buf = ctypes.create_unicode_buffer(256)
        user32.GetClassNameW(ctypes.c_void_p(hwnd), cls_buf, 256)
        proc_name = ""
        if pid:
            try:
                import psutil

                proc_name = str(psutil.Process(pid).name() or "")
            except Exception:
                proc_name = ""
        return ForegroundInfo(hwnd=hwnd, pid=pid, process_name=proc_name, window_class=cls_buf.value)

    def _run_uia_ps(
        self,
        *,
        mode: str = "observe",
        locked_pid: int | None = None,
        allowed_tabs: Iterable[str] = (),
        timeout: float = 8.0,
    ) -> dict[str, Any]:
        if sys.platform != "win32":
            return {"ok": False, "error": "windows_only"}
        env = os.environ.copy()
        env["OLIRM_MODE"] = mode
        env["OLIRM_LOCKED_PID"] = str(int(locked_pid)) if locked_pid else "0"
        cleaned_tabs = [
            re.sub(
                r"\.\s*(?:Unmodified|Modified)\.?$",
                "",
                re.sub(r"\s*[-–—]\s*Notepad\s*$", "", str(t or ""), flags=re.IGNORECASE),
                flags=re.IGNORECASE,
            )
            .lstrip("*")
            .strip()
            .lower()
            for t in allowed_tabs
        ]
        env["OLIRM_ALLOWED_TABS"] = "|".join(t for t in cleaned_tabs if t)
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", _UIA_OBSERVE_PS],
                env=env,
                capture_output=True,
                text=True,
                timeout=timeout,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            raw = (proc.stdout or "").strip()
            if not raw:
                return {"ok": False, "error": "uia_empty_output"}
            data = json.loads(raw)
            return data if isinstance(data, dict) else {"ok": False, "error": "uia_invalid_json"}
        except Exception as exc:
            logger.debug("Skydive UIA call failed (%s)", type(exc).__name__)
            return {"ok": False, "error": type(exc).__name__}

    def open_fresh_blank_notepad_tab(self) -> tuple[bool, int, int, str, str]:
        """Launch Notepad (or open a brand-new blank tab) and confirm it is blank."""
        if sys.platform != "win32":
            return (False, 0, 0, "", "Skydive Notepad backend requires Windows.")

        # Always launch Notepad cleanly (on Win 11, notepad.exe opens or focuses a window).
        try:
            subprocess.Popen(["notepad.exe"], close_fds=True)
        except OSError as exc:
            return (False, 0, 0, "", f"Could not launch Notepad: {type(exc).__name__}")

        deadline = time.monotonic() + 5.0
        fg = ForegroundInfo(0, 0, "", "")
        while time.monotonic() < deadline:
            fg = self.get_foreground_info()
            if fg.process_name.lower() in {"notepad", "notepad.exe"} and fg.hwnd and fg.pid:
                break
            time.sleep(0.15)
        if fg.process_name.lower() not in {"notepad", "notepad.exe"} or not fg.hwnd:
            return (False, 0, 0, "", "Notepad did not come to the foreground.")

        try:
            ctypes.windll.user32.SetForegroundWindow(ctypes.c_void_p(fg.hwnd))
        except Exception:
            pass
        time.sleep(0.15)

        # Check if the current tab is already a blank Untitled tab; if not, open a NEW blank tab (Ctrl+N).
        obs = self.observe_uia(
            locked_pid=fg.pid,
            locked_hwnd=fg.hwnd,
            locked_tab_name="",
            allowed_saved_basenames=(),
        )
        tab_cand = (obs.active_tab_title or obs.window_title or "").strip()
        is_untitled = is_allowed_tab_label(tab_cand, "Untitled", ())
        if not (is_untitled and obs.document_is_blank):
            ok_sc, sc_err = self.execute_shortcut("ctrl+n")
            if not ok_sc:
                return (False, 0, 0, "", f"Failed to open a new blank Notepad tab: {sc_err}")
            time.sleep(0.45)
            fg = self.get_foreground_info()
            obs = self.observe_uia(
                locked_pid=fg.pid,
                locked_hwnd=fg.hwnd,
                locked_tab_name="",
                allowed_saved_basenames=(),
            )
            tab_cand = (obs.active_tab_title or obs.window_title or "").strip()
            if not (is_allowed_tab_label(tab_cand, "Untitled", ()) and obs.document_is_blank):
                return (
                    False,
                    0,
                    0,
                    "",
                    "Could not verify a brand-new blank Notepad tab. Refusing to read or modify existing tabs.",
                )

        locked_tab = re.sub(
            r"\.\s*(?:Unmodified|Modified)\.?$",
            "",
            (obs.active_tab_title or "Untitled").lstrip("*").strip(),
            flags=re.IGNORECASE,
        ).strip() or "Untitled"
        return (True, obs.hwnd or fg.hwnd, obs.pid or fg.pid, locked_tab, "")

    def observe_uia(
        self,
        *,
        locked_pid: int | None,
        locked_hwnd: int | None,
        locked_tab_name: str,
        allowed_saved_basenames: Iterable[str],
    ) -> ScreenObservation:
        allowed_list: list[str] = []
        if locked_tab_name:
            allowed_list.append(locked_tab_name)
            if locked_tab_name.strip().lower() in {"untitled", "notepad", "new tab"}:
                allowed_list.extend(["untitled", "notepad", "new tab"])
        for b in allowed_saved_basenames:
            if b:
                allowed_list.append(b)
                allowed_list.append(Path(b).stem)

        data = self._run_uia_ps(
            mode="observe",
            locked_pid=locked_pid,
            allowed_tabs=allowed_list if locked_tab_name else (),
        )
        obs = ScreenObservation(observed_at=time.time(), observation_mode="uia")
        obs.hwnd = int(data.get("hwnd") or 0)
        obs.pid = int(data.get("pid") or 0)
        obs.process_name = str(data.get("process_name") or "")
        obs.window_class = str(data.get("window_class") or "")
        obs.window_title = str(data.get("window_title") or "")
        obs.active_tab_title = str(data.get("active_tab_title") or "")
        wr = data.get("window_rect") or [0, 0, 0, 0]
        if isinstance(wr, list) and len(wr) == 4:
            obs.window_rect = (int(wr[0]), int(wr[1]), int(wr[2]), int(wr[3]))
        obs.focused_element = _parse_uia_el(data.get("focused_element"))

        if not data.get("ok"):
            obs.error = str(data.get("error") or "uia_error")
            obs.window_context = WindowContextKind.FOREIGN_OR_UNKNOWN
            return obs

        if data.get("tab_blocked"):
            obs.error = "tab_changed"
            obs.window_context = WindowContextKind.FOREIGN_OR_UNKNOWN
            return obs

        raw_ctrls = data.get("controls") or []
        if isinstance(raw_ctrls, dict):
            raw_ctrls = [raw_ctrls]
        parsed_ctrls = [_parse_uia_el(c) for c in raw_ctrls]
        obs.controls = [c for c in parsed_ctrls if c is not None]
        obs.document_text_preview = str(data.get("document_text_preview") or "")
        obs.document_is_blank = bool(data.get("document_is_blank", False))
        obs.window_context = classify_window_context(
            obs,
            locked_pid=locked_pid,
            locked_hwnd=locked_hwnd,
            locked_tab_name=locked_tab_name or "Untitled",
            allowed_saved_basenames=allowed_saved_basenames,
        )
        return obs

    def verify_before_type(
        self, *, locked_pid: int, locked_hwnd: int
    ) -> tuple[bool, str, UIAElementInfo | None]:
        data = self._run_uia_ps(mode="verify_type", locked_pid=locked_pid, timeout=4.0)
        if not data.get("ok"):
            return (False, str(data.get("error") or "focus_verification_failed"), None)
        fe = _parse_uia_el(data.get("focused_element"))
        if fe is None:
            return (False, "focused_element_unknown", None)
        if fe.is_password:
            return (False, "password_field", fe)
        return (True, "ok", fe)

    def capture_window_screenshot_fallback(
        self,
        *,
        hwnd: int,
        window_rect: tuple[int, int, int, int],
        locked_pid: int,
    ) -> bytes | None:
        if sys.platform != "win32":
            return None
        fg = self.get_foreground_info()
        if fg.process_name.lower() not in {"notepad", "notepad.exe"} or fg.pid != locked_pid:
            return None
        left, top, right, bottom = window_rect
        w = max(1, right - left)
        h = max(1, bottom - top)
        if w < 20 or h < 20:
            return None

        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
            tmp_path = Path(tf.name)
        env = os.environ.copy()
        env["OLIRM_CAPTURE_X"] = str(left)
        env["OLIRM_CAPTURE_Y"] = str(top)
        env["OLIRM_CAPTURE_W"] = str(w)
        env["OLIRM_CAPTURE_H"] = str(h)
        env["OLIRM_CAPTURE_MAX_WIDTH"] = "1280"
        env["OLIRM_CAPTURE_PATH"] = str(tmp_path).replace("\x00", "")
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", _CAPTURE_RECT_PS],
                env=env,
                capture_output=True,
                text=True,
                timeout=12,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if proc.returncode != 0 or not tmp_path.exists():
                return None
            return tmp_path.read_bytes()
        except Exception:
            return None
        finally:
            try:
                if tmp_path.exists():
                    os.remove(tmp_path)
            except OSError:
                pass

    def execute_click(self, x: int, y: int) -> tuple[bool, str]:
        try:
            from pynput.mouse import Button, Controller as MouseController

            mouse = MouseController()
            mouse.position = (int(x), int(y))
            mouse.click(Button.left, 1)
            return (True, "ok")
        except Exception as exc:
            return (False, type(exc).__name__)

    def execute_type(
        self,
        text: str,
        *,
        locked_pid: int,
        stop_event: threading.Event,
        chunk_size: int = 8,
        chunk_delay: float = 0.02,
    ) -> tuple[bool, int, str]:
        try:
            from pynput.keyboard import Controller as KeyController

            kb = KeyController()
            typed = 0
            step = max(1, int(chunk_size))
            for idx in range(0, len(text), step):
                if stop_event.is_set():
                    return (False, typed, "stopped")
                fg = self.get_foreground_info()
                if fg.process_name.lower() not in {"notepad", "notepad.exe"} or fg.pid != locked_pid:
                    return (False, typed, "focus_lost")
                chunk = text[idx : idx + step]
                kb.type(chunk)
                typed += len(chunk)
                if chunk_delay > 0 and idx + step < len(text):
                    if stop_event.wait(chunk_delay):
                        return (False, typed, "stopped")
            return (True, typed, "ok")
        except Exception as exc:
            return (False, 0, type(exc).__name__)

    def execute_shortcut(self, keys: str) -> tuple[bool, str]:
        sc = normalize_shortcut(keys)
        parts = [p for p in sc.split("+") if p]
        if not parts:
            return (False, "empty_shortcut")
        try:
            from pynput.keyboard import Controller as KeyController, Key

            special = {
                "ctrl": Key.ctrl,
                "alt": Key.alt,
                "shift": Key.shift,
                "win": Key.cmd,
                "enter": Key.enter,
                "tab": Key.tab,
                "esc": Key.esc,
                "space": Key.space,
                "backspace": Key.backspace,
                "delete": Key.delete,
                "home": Key.home,
                "end": Key.end,
                "up": Key.up,
                "down": Key.down,
                "left": Key.left,
                "right": Key.right,
            }
            kb = KeyController()
            resolved = [special.get(p, p) for p in parts]
            for k in resolved:
                kb.press(k)
            for k in reversed(resolved):
                kb.release(k)
            return (True, "ok")
        except Exception as exc:
            return (False, type(exc).__name__)

    def execute_scroll(self, direction: str, amount: int = 4) -> tuple[bool, str]:
        try:
            from pynput.mouse import Controller as MouseController

            mouse = MouseController()
            delta = -abs(int(amount or 4)) if direction.lower() == "down" else abs(int(amount or 4))
            mouse.scroll(0, delta)
            return (True, "ok")
        except Exception as exc:
            return (False, type(exc).__name__)
