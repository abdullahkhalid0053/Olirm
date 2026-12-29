"""Windows UI Automation-first allowlisted desktop backend for Olirm Control (Stage 1)."""

from __future__ import annotations

import base64
import ctypes
from ctypes import wintypes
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

from core.control.models import (
    ALLOWED_APP_SPECS,
    DEFAULT_ALLOWED_APPS,
    ScreenObservation,
    UIAElementInfo,
    WindowContextKind,
)
from core.control.policy import (
    classify_window_context,
    is_allowed_tab_label,
    is_blocked_app_or_window,
    normalize_app_key,
    normalize_shortcut,
)

logger = logging.getLogger("nuvos.control.uia")


@dataclass(frozen=True)
class ForegroundInfo:
    hwnd: int
    pid: int
    process_name: str
    window_class: str


def normalize_line_endings(text: str) -> str:
    """Normalize Windows CRLF and Notepad RichEditD2DPT CR line endings to LF."""
    return (text or "").replace("\r\n", "\n").replace("\r", "\n")


class ControlBackend(Protocol):
    """Protocol implemented by WindowsControlBackend and unit-test mocks."""

    def get_foreground_info(self) -> ForegroundInfo: ...

    def open_allowed_app(self, app_key: str) -> tuple[bool, int, int, str, str]: ...

    def open_fresh_blank_notepad_tab(self) -> tuple[bool, int, int, str, str]: ...

    def list_allowlisted_windows(self, allowed_apps: Iterable[str] = DEFAULT_ALLOWED_APPS) -> list[dict[str, Any]]: ...

    def observe_uia(
        self,
        *,
        locked_pid: int | None,
        locked_hwnd: int | None,
        locked_tab_name: str,
        allowed_saved_basenames: Iterable[str],
        allowed_unsaved_labels: Iterable[str] = (),
        locked_tab_rid: str = "",
        active_app_key: str = "notepad",
        allowed_apps: Iterable[str] = DEFAULT_ALLOWED_APPS,
    ) -> ScreenObservation: ...

    def verify_before_type(
        self, *, locked_pid: int, locked_hwnd: int, active_app_key: str = "notepad"
    ) -> tuple[bool, str, UIAElementInfo | None]: ...

    def read_focused_text(
        self, *, locked_pid: int, locked_hwnd: int, active_app_key: str = "notepad"
    ) -> tuple[bool, str, str]: ...

    def capture_window_screenshot_fallback(
        self,
        *,
        hwnd: int,
        window_rect: tuple[int, int, int, int],
        locked_pid: int,
        active_app_key: str = "notepad",
    ) -> bytes | None: ...

    def execute_invoke_control(
        self,
        *,
        name: str,
        control_type: str = "",
        automation_id: str = "",
        locked_pid: int,
        active_app_key: str = "notepad",
    ) -> tuple[bool, str]: ...

    def execute_click(self, x: int, y: int) -> tuple[bool, str]: ...

    def execute_type(
        self,
        text: str,
        *,
        locked_pid: int,
        stop_event: threading.Event,
        chunk_size: int = 8,
        chunk_delay: float = 0.02,
        append: bool = True,
        active_app_key: str = "notepad",
    ) -> tuple[bool, int, str]: ...

    def execute_shortcut(self, keys: str) -> tuple[bool, str]: ...

    def execute_scroll(self, direction: str, amount: int = 4) -> tuple[bool, str]: ...


def _allowed_procs_for_app(app_key: str) -> frozenset[str]:
    spec = ALLOWED_APP_SPECS.get(normalize_app_key(app_key or "notepad"))
    return spec.process_names if spec else frozenset({"notepad", "notepad.exe"})


def _proc_list_env(app_key: str) -> str:
    return "|".join(sorted(p.removesuffix(".exe") for p in _allowed_procs_for_app(app_key)))


_UIA_READ_FOCUSED_TEXT_PS = r"""
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class OlReadWin {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern int GetWindowLongW(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, StringBuilder lParam);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
"@
$lockedPid = 0
if ($env:OLIRM_LOCKED_PID) { [void][int]::TryParse($env:OLIRM_LOCKED_PID, [ref]$lockedPid) }
$allowedProcsRaw = if ($env:OLIRM_ALLOWED_PROCS) { [string]$env:OLIRM_ALLOWED_PROCS } else { 'notepad' }
$allowedProcs = @($allowedProcsRaw.Split('|') | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })
$hwnd = [OlReadWin]::GetForegroundWindow()
if ($hwnd -eq [IntPtr]::Zero) {
    [PSCustomObject]@{ ok = $false; error = 'no_foreground_window' } | ConvertTo-Json -Compress
    exit 0
}
[uint32]$winPid = 0
[void][OlReadWin]::GetWindowThreadProcessId($hwnd, [ref]$winPid)
$procName = ''
try {
    $p = Get-Process -Id $winPid -ErrorAction SilentlyContinue
    if ($p) { $procName = [string]$p.ProcessName }
} catch {}
$procBase = $procName.ToLowerInvariant() -replace '\.exe$', ''
if ($allowedProcs -notcontains $procBase) {
    [PSCustomObject]@{ ok = $false; error = 'foreign_process' } | ConvertTo-Json -Compress
    exit 0
}
if (($lockedPid -gt 0) -and ([int]$winPid -ne $lockedPid)) {
    [PSCustomObject]@{ ok = $false; error = 'pid_mismatch' } | ConvertTo-Json -Compress
    exit 0
}
$fe = $null
try { $fe = [System.Windows.Automation.AutomationElement]::FocusedElement } catch {}
if ($fe -eq $null) {
    [PSCustomObject]@{ ok = $false; error = 'focused_element_unknown' } | ConvertTo-Json -Compress
    exit 0
}
if ([bool]$fe.Current.IsPassword) {
    [PSCustomObject]@{ ok = $false; error = 'password_field' } | ConvertTo-Json -Compress
    exit 0
}
$targetEl = $fe
$tp = $null
$vp = $null
if (-not $targetEl.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp) -and
    -not $targetEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    if ($root -ne $null) {
        $docCond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Document
        )
        $docEl = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $docCond)
        if ($docEl -ne $null -and -not [bool]$docEl.Current.IsPassword) {
            $targetEl = $docEl
        }
    }
}
$tp = $null
if ($targetEl.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp)) {
    $txt = [string]$tp.DocumentRange.GetText(100000)
    [PSCustomObject]@{ ok = $true; text = $txt; source = 'text_pattern' } | ConvertTo-Json -Compress
    exit 0
}
$vp = $null
if ($targetEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
    $txt = [string]$vp.Current.Value
    [PSCustomObject]@{ ok = $true; text = $txt; source = 'value_pattern' } | ConvertTo-Json -Compress
    exit 0
}
# Win32 common dialogs (e.g. Save As #32770 File name Edit aid=1001) do not expose UIA Text/ValuePattern.
# Only read via WM_GETTEXT when class is strictly Edit, owned by locked PID, and NOT ES_PASSWORD (0x0020).
$feClass = ''
$feHwndVal = 0
try {
    $feClass = [string]$fe.Current.ClassName
    $feHwndVal = [int64]$fe.Current.NativeWindowHandle
} catch {}
if (($feClass -eq 'Edit') -and ($feHwndVal -gt 0)) {
    $feHwnd = [IntPtr]$feHwndVal
    [uint32]$fePid = 0
    [void][OlReadWin]::GetWindowThreadProcessId($feHwnd, [ref]$fePid)
    if (($lockedPid -eq 0) -or ([int]$fePid -eq $lockedPid)) {
        $GWL_STYLE = -16
        $ES_PASSWORD = 0x0020
        $style = [OlReadWin]::GetWindowLongW($feHwnd, $GWL_STYLE)
        if (($style -band $ES_PASSWORD) -ne 0) {
            [PSCustomObject]@{ ok = $false; error = 'password_field' } | ConvertTo-Json -Compress
            exit 0
        }
        $WM_GETTEXTLENGTH = 0x000E
        $WM_GETTEXT = 0x000D
        $len = [int][OlReadWin]::SendMessageW($feHwnd, $WM_GETTEXTLENGTH, [IntPtr]::Zero, [IntPtr]::Zero)
        if ($len -ge 0 -and $len -le 4096) {
            $cap = $len + 1
            $sb = New-Object System.Text.StringBuilder $cap
            [void][OlReadWin]::SendMessageW($feHwnd, $WM_GETTEXT, [IntPtr]$cap, $sb)
            [PSCustomObject]@{ ok = $true; text = $sb.ToString(); source = 'win32_wm_gettext' } | ConvertTo-Json -Compress
            exit 0
        }
    }
}
[PSCustomObject]@{ ok = $false; error = 'uia_unreadable' } | ConvertTo-Json -Compress
"""

_UIA_SET_VALUE_PS = r"""
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class OlSetWin {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@
$lockedPid = 0
if ($env:OLIRM_LOCKED_PID) { [void][int]::TryParse($env:OLIRM_LOCKED_PID, [ref]$lockedPid) }
$allowedProcsRaw = if ($env:OLIRM_ALLOWED_PROCS) { [string]$env:OLIRM_ALLOWED_PROCS } else { 'notepad' }
$allowedProcs = @($allowedProcsRaw.Split('|') | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })
$appendMode = ($env:OLIRM_APPEND_MODE -eq '1')
$b64 = [string]$env:OLIRM_TEXT_B64
$newText = ''
try {
    $bytes = [System.Convert]::FromBase64String($b64)
    $newText = [System.Text.Encoding]::UTF8.GetString($bytes)
} catch {
    [PSCustomObject]@{ ok = $false; error = 'invalid_text_payload' } | ConvertTo-Json -Compress
    exit 0
}
$hwnd = [OlSetWin]::GetForegroundWindow()
if ($hwnd -eq [IntPtr]::Zero) {
    [PSCustomObject]@{ ok = $false; error = 'no_foreground_window' } | ConvertTo-Json -Compress
    exit 0
}
[uint32]$winPid = 0
[void][OlSetWin]::GetWindowThreadProcessId($hwnd, [ref]$winPid)
$procName = ''
try {
    $p = Get-Process -Id $winPid -ErrorAction SilentlyContinue
    if ($p) { $procName = [string]$p.ProcessName }
} catch {}
$procBase = $procName.ToLowerInvariant() -replace '\.exe$', ''
if ($allowedProcs -notcontains $procBase) {
    [PSCustomObject]@{ ok = $false; error = 'foreign_process' } | ConvertTo-Json -Compress
    exit 0
}
if (($lockedPid -gt 0) -and ([int]$winPid -ne $lockedPid)) {
    [PSCustomObject]@{ ok = $false; error = 'pid_mismatch' } | ConvertTo-Json -Compress
    exit 0
}
$fe = $null
try { $fe = [System.Windows.Automation.AutomationElement]::FocusedElement } catch {}
if ($fe -eq $null) {
    [PSCustomObject]@{ ok = $false; error = 'focused_element_unknown' } | ConvertTo-Json -Compress
    exit 0
}
if ([bool]$fe.Current.IsPassword) {
    [PSCustomObject]@{ ok = $false; error = 'password_field' } | ConvertTo-Json -Compress
    exit 0
}
$targetEl = $fe
$vp = $null
if (-not $targetEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
    if ($appendMode) {
        $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
        if ($root -ne $null) {
            $docCond = New-Object System.Windows.Automation.PropertyCondition(
                [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                [System.Windows.Automation.ControlType]::Document
            )
            $docEl = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $docCond)
            if ($docEl -ne $null -and -not [bool]$docEl.Current.IsPassword) {
                $targetEl = $docEl
            }
        }
    }
}
$vp = $null
if (-not $targetEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
    [PSCustomObject]@{ ok = $false; error = 'value_pattern_unavailable' } | ConvertTo-Json -Compress
    exit 0
}
if ([bool]$vp.Current.IsReadOnly) {
    [PSCustomObject]@{ ok = $false; error = 'control_read_only' } | ConvertTo-Json -Compress
    exit 0
}
$targetVal = $newText
if ($appendMode) {
    $existing = ''
    $tp = $null
    if ($targetEl.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp)) {
        $existing = [string]$tp.DocumentRange.GetText(100000)
    } else {
        $existing = [string]$vp.Current.Value
    }
    $targetVal = $existing + $newText
}
try {
    $vp.SetValue($targetVal)
    [PSCustomObject]@{ ok = $true; chars = $newText.Length; method = 'uia_value_pattern' } | ConvertTo-Json -Compress
} catch {
    [PSCustomObject]@{ ok = $false; error = 'set_value_failed' } | ConvertTo-Json -Compress
}
"""

# Hardened env-parameterized UIA observer (NO string interpolation, NO other-tab reading on Notepad).
_UIA_OBSERVE_PS = r"""
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class OlWin {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$lockedPid = 0
if ($env:OLIRM_LOCKED_PID) { [void][int]::TryParse($env:OLIRM_LOCKED_PID, [ref]$lockedPid) }
$lockedHwnd = [int64]0
if ($env:OLIRM_LOCKED_HWND) { [void][int64]::TryParse($env:OLIRM_LOCKED_HWND, [ref]$lockedHwnd) }
$skipTabCheck = ($env:OLIRM_SKIP_TAB_CHECK -eq '1')
$allowedProcsRaw = if ($env:OLIRM_ALLOWED_PROCS) { [string]$env:OLIRM_ALLOWED_PROCS } else { 'notepad' }
$allowedProcs = @($allowedProcsRaw.Split('|') | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })
$checkOnly = ($env:OLIRM_MODE -eq 'verify_type')

$hwnd = [OlWin]::GetForegroundWindow()
if ($hwnd -eq [IntPtr]::Zero) {
    [PSCustomObject]@{ ok = $false; error = 'no_foreground_window' } | ConvertTo-Json -Compress
    exit 0
}
[uint32]$winPid = 0
[void][OlWin]::GetWindowThreadProcessId($hwnd, [ref]$winPid)
$procName = ''
try {
    $p = Get-Process -Id $winPid -ErrorAction SilentlyContinue
    if ($p) { $procName = [string]$p.ProcessName }
} catch {}
$clsSb = New-Object System.Text.StringBuilder 256
[void][OlWin]::GetClassNameW($hwnd, $clsSb, 256)
$winClass = $clsSb.ToString()

$rectObj = New-Object OlWin+RECT
[void][OlWin]::GetWindowRect($hwnd, [ref]$rectObj)
$winRect = @([int]$rectObj.Left, [int]$rectObj.Top, [int]$rectObj.Right, [int]$rectObj.Bottom)

$procBase = $procName.ToLowerInvariant() -replace '\.exe$', ''
if ($allowedProcs -notcontains $procBase) {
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

$activeTab = ''
$activeTabRid = ''
if (-not $skipTabCheck -and $root -ne $null) {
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
                        try { $activeTabRid = ($ti.GetRuntimeId() -join '.') } catch {}
                        break
                    }
                }
            } catch {}
        }
    } catch {}

    $isDialogWin = ($winClass -eq '#32770') -or ($winClass -eq 'ApplicationFrameWindow_Dialog') -or (($lockedHwnd -gt 0) -and ([int64]$hwnd -ne $lockedHwnd))
    $lockedTabRid = [string]$env:OLIRM_LOCKED_TAB_RID
    if (-not $isDialogWin -and $lockedTabRid -and $activeTabRid -and ($activeTabRid -ne $lockedTabRid)) {
        [PSCustomObject]@{
            ok = $true; hwnd = [int64]$hwnd; pid = [int]$winPid
            process_name = $procName; window_class = $winClass; window_title = $winTitle
            active_tab_title = $activeTab; active_tab_rid = $activeTabRid; window_rect = $winRect
            focused_element = $focusedEl; controls = @()
            document_text_preview = ''; document_is_blank = $false
            tab_blocked = $true
        } | ConvertTo-Json -Depth 5 -Compress
        exit 0
    }
    $allowedRaw = [string]$env:OLIRM_ALLOWED_TABS
    if ($allowedRaw -and -not $isDialogWin) {
        $allowedList = @($allowedRaw.Split('|') | ForEach-Object { (($_ -replace '[\\/:*?"<>|]+', ' ') -replace '\s+', ' ').Trim().ToLowerInvariant() } | Where-Object { $_ })
        $cand = if ($activeTab) { $activeTab } else { ($winTitle -replace '\s*[-\u2013\u2014]\s*Notepad\s*$', '') }
        $cand = ($cand -replace '\.\s*(Unmodified|Modified)\.?$', '')
        $candNorm = (($cand.Trim().TrimStart('*') -replace '[\\/:*?"<>|]+', ' ') -replace '\s+', ' ').Trim().ToLowerInvariant()
        $candNoEll = $candNorm.TrimEnd([char]0x2026).TrimEnd('.').Trim()
        $tabMatched = ($allowedList -contains $candNorm)
        if (-not $tabMatched -and $candNoEll.Length -ge 4 -and ($candNorm.EndsWith([string][char]0x2026) -or $candNorm.EndsWith('...'))) {
            foreach ($al in $allowedList) {
                if ($al.StartsWith($candNoEll)) { $tabMatched = $true; break }
            }
        }
        if ($allowedList.Count -gt 0 -and -not $tabMatched) {
            [PSCustomObject]@{
                ok = $true; hwnd = [int64]$hwnd; pid = [int]$winPid
                process_name = $procName; window_class = $winClass; window_title = $winTitle
                active_tab_title = $activeTab; active_tab_rid = $activeTabRid; window_rect = $winRect
                focused_element = $focusedEl; controls = @()
                document_text_preview = ''; document_is_blank = $false
                tab_blocked = $true
            } | ConvertTo-Json -Depth 5 -Compress
            exit 0
        }
    }
}

$controls = @()
$docPreview = ''
$docIsBlank = $false
$foundDoc = $false

if ($root -ne $null) {
    $wanted = @('Document','Edit','Button','CheckBox','RadioButton','ComboBox','ListItem','SplitButton','Text')
    $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $idx = 1
    foreach ($el in $all) {
        if ($idx -gt 80) { break }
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
            } elseif (-not $foundDoc -and $converted.automation_id -eq 'CalculatorResults') {
                $docPreview = $converted.name
                $docIsBlank = ([string]::IsNullOrWhiteSpace($docPreview))
                $foundDoc = $true
            }
        } catch {}
    }
}

[PSCustomObject]@{
    ok = $true; hwnd = [int64]$hwnd; pid = [int]$winPid
    process_name = $procName; window_class = $winClass; window_title = $winTitle
    active_tab_title = $activeTab; active_tab_rid = $activeTabRid; window_rect = $winRect
    focused_element = $focusedEl; controls = $controls
    document_text_preview = $docPreview; document_is_blank = $docIsBlank
    tab_blocked = $false
} | ConvertTo-Json -Depth 5 -Compress
"""

_UIA_INVOKE_CONTROL_PS = r"""
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class OlInvWin {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@
$lockedPid = 0
if ($env:OLIRM_LOCKED_PID) { [void][int]::TryParse($env:OLIRM_LOCKED_PID, [ref]$lockedPid) }
$allowedProcsRaw = if ($env:OLIRM_ALLOWED_PROCS) { [string]$env:OLIRM_ALLOWED_PROCS } else { 'notepad' }
$allowedProcs = @($allowedProcsRaw.Split('|') | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })
$targetName = [string]$env:OLIRM_TARGET_NAME
$targetType = [string]$env:OLIRM_TARGET_TYPE
$targetAid = [string]$env:OLIRM_TARGET_AID
if (-not $targetName -and -not $targetAid) {
    [PSCustomObject]@{ ok = $false; error = 'missing_target_name' } | ConvertTo-Json -Compress
    exit 0
}
$hwnd = [OlInvWin]::GetForegroundWindow()
if ($hwnd -eq [IntPtr]::Zero) {
    [PSCustomObject]@{ ok = $false; error = 'no_foreground_window' } | ConvertTo-Json -Compress
    exit 0
}
[uint32]$winPid = 0
[void][OlInvWin]::GetWindowThreadProcessId($hwnd, [ref]$winPid)
$procName = ''
try {
    $p = Get-Process -Id $winPid -ErrorAction SilentlyContinue
    if ($p) { $procName = [string]$p.ProcessName }
} catch {}
$procBase = $procName.ToLowerInvariant() -replace '\.exe$', ''
if ($allowedProcs -notcontains $procBase) {
    [PSCustomObject]@{ ok = $false; error = 'foreign_process' } | ConvertTo-Json -Compress
    exit 0
}
if (($lockedPid -gt 0) -and ([int]$winPid -ne $lockedPid)) {
    [PSCustomObject]@{ ok = $false; error = 'pid_mismatch' } | ConvertTo-Json -Compress
    exit 0
}
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($root -eq $null) {
    [PSCustomObject]@{ ok = $false; error = 'no_root' } | ConvertTo-Json -Compress
    exit 0
}
$conds = New-Object System.Collections.Generic.List[System.Windows.Automation.Condition]
if ($targetName) {
    $conds.Add((New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $targetName)))
}
if ($targetAid) {
    $conds.Add((New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, $targetAid)))
}
$searchCond = if ($conds.Count -eq 1) { $conds[0] } else { New-Object System.Windows.Automation.AndCondition($conds.ToArray()) }
$el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $searchCond)
if ($el -eq $null) {
    [PSCustomObject]@{ ok = $false; error = 'control_not_found' } | ConvertTo-Json -Compress
    exit 0
}
if ([bool]$el.Current.IsPassword) {
    [PSCustomObject]@{ ok = $false; error = 'password_field' } | ConvertTo-Json -Compress
    exit 0
}
$inv = $null
if (-not $el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$inv)) {
    [PSCustomObject]@{ ok = $false; error = 'invoke_pattern_unavailable' } | ConvertTo-Json -Compress
    exit 0
}
$inv.Invoke()
[PSCustomObject]@{ ok = $true; method = 'uia_invoke' } | ConvertTo-Json -Compress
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


class WindowsControlBackend:
    """Real Windows UI Automation + ctypes + pynput backend scoped to allowlisted apps."""

    def __init__(self) -> None:
        self.last_locked_tab_rid: str = ""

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

    @staticmethod
    def _window_title(hwnd: int) -> str:
        if sys.platform != "win32" or not hwnd:
            return ""
        user32 = ctypes.windll.user32
        n = int(user32.GetWindowTextLengthW(ctypes.c_void_p(hwnd)) or 0)
        if n <= 0:
            return ""
        buf = ctypes.create_unicode_buffer(n + 1)
        user32.GetWindowTextW(ctypes.c_void_p(hwnd), buf, n + 1)
        return buf.value

    def list_allowlisted_windows(
        self, allowed_apps: Iterable[str] = DEFAULT_ALLOWED_APPS
    ) -> list[dict[str, Any]]:
        """List visible windows strictly for approved allowlisted apps (never reveals blocked/foreign titles)."""
        if sys.platform != "win32":
            return []
        import psutil

        norm_allowed = {normalize_app_key(a) for a in allowed_apps if a}
        user32 = ctypes.windll.user32
        found: list[dict[str, Any]] = []

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def _cb(hwnd: int, lparam: int) -> bool:
            if not user32.IsWindowVisible(hwnd):
                return True
            pid_val = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid_val))
            pid = int(pid_val.value or 0)
            if not pid:
                return True
            try:
                proc = str(psutil.Process(pid).name() or "").lower()
            except Exception:
                return True
            title = self._window_title(int(hwnd))
            if is_blocked_app_or_window(process_name=proc, window_title=title):
                return True
            for key in norm_allowed:
                spec = ALLOWED_APP_SPECS.get(key)
                if not spec or proc not in spec.process_names:
                    continue
                if spec.title_keywords and not any(kw in title.lower() for kw in spec.title_keywords):
                    continue
                found.append({"app_key": key, "hwnd": int(hwnd), "pid": pid, "display_name": spec.display_name})
                break
            return True

        user32.EnumWindows(_cb, 0)
        return found

    def _run_uia_ps(
        self,
        *,
        mode: str = "observe",
        locked_pid: int | None = None,
        locked_hwnd: int | None = None,
        allowed_tabs: Iterable[str] = (),
        locked_tab_rid: str = "",
        active_app_key: str = "notepad",
        timeout: float = 12.0,
    ) -> dict[str, Any]:
        if sys.platform != "win32":
            return {"ok": False, "error": "windows_only"}
        app_key = normalize_app_key(active_app_key or "notepad")
        env = os.environ.copy()
        env["OLIRM_MODE"] = mode
        env["OLIRM_LOCKED_PID"] = str(int(locked_pid)) if locked_pid else "0"
        env["OLIRM_LOCKED_HWND"] = str(int(locked_hwnd)) if locked_hwnd else "0"
        env["OLIRM_LOCKED_TAB_RID"] = str(locked_tab_rid or "").strip()
        env["OLIRM_ALLOWED_PROCS"] = _proc_list_env(app_key)
        env["OLIRM_SKIP_TAB_CHECK"] = "0" if app_key == "notepad" else "1"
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
            logger.debug("Olirm Control UIA call failed (%s)", type(exc).__name__)
            return {"ok": False, "error": type(exc).__name__}

    def open_allowed_app(self, app_key: str) -> tuple[bool, int, int, str, str]:
        """Launch or focus an allowlisted Stage 1 app (notepad, calculator, paint)."""
        key = normalize_app_key(app_key)
        if key == "notepad":
            return self.open_fresh_blank_notepad_tab()
        spec = ALLOWED_APP_SPECS.get(key)
        if spec is None:
            return (False, 0, 0, "", f"Unsupported app '{app_key}'.")
        if sys.platform != "win32":
            return (False, 0, 0, "", "Olirm Control requires Windows.")

        try:
            subprocess.Popen([spec.launch_exe], close_fds=True, cwd=tempfile.gettempdir())
        except OSError as exc:
            return (False, 0, 0, "", f"Could not launch {spec.display_name}: {type(exc).__name__}")

        deadline = time.monotonic() + 6.0
        fg = ForegroundInfo(0, 0, "", "")
        while time.monotonic() < deadline:
            fg = self.get_foreground_info()
            proc_low = fg.process_name.lower()
            title = self._window_title(fg.hwnd)
            if proc_low in spec.process_names and fg.hwnd and fg.pid:
                if not spec.title_keywords or any(kw in title.lower() for kw in spec.title_keywords):
                    self.last_locked_tab_rid = ""
                    return (True, fg.hwnd, fg.pid, spec.display_name, "")
            time.sleep(0.15)
        return (False, 0, 0, "", f"{spec.display_name} did not come to the foreground.")

    def open_fresh_blank_notepad_tab(self) -> tuple[bool, int, int, str, str]:
        """Launch Notepad (or open a brand-new blank tab) and confirm it is blank."""
        if sys.platform != "win32":
            return (False, 0, 0, "", "Olirm Control Notepad backend requires Windows.")

        try:
            subprocess.Popen(["notepad.exe"], close_fds=True, cwd=tempfile.gettempdir())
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

        obs = self.observe_uia(
            locked_pid=fg.pid,
            locked_hwnd=fg.hwnd,
            locked_tab_name="",
            allowed_saved_basenames=(),
            active_app_key="notepad",
        )
        if obs.error in {"foreign_process", "pid_mismatch", "no_foreground_window"} or obs.process_name.lower() not in {"notepad", "notepad.exe"}:
            return (False, 0, 0, "", "Notepad lost focus before verifying a blank tab.")
        tab_cand = (obs.active_tab_title or obs.window_title or "").strip()
        is_untitled = is_allowed_tab_label(tab_cand, "Untitled", ())
        if not (is_untitled and obs.document_is_blank):
            fg_check = self.get_foreground_info()
            if fg_check.process_name.lower() not in {"notepad", "notepad.exe"} or fg_check.pid != fg.pid:
                return (False, 0, 0, "", "Notepad lost focus before opening a new blank tab.")
            ok_sc, sc_err = self.execute_shortcut("ctrl+n")
            if not ok_sc:
                return (False, 0, 0, "", f"Failed to open a new blank Notepad tab: {sc_err}")
            time.sleep(0.45)
            fg = self.get_foreground_info()
            if fg.process_name.lower() not in {"notepad", "notepad.exe"} or not fg.hwnd:
                return (False, 0, 0, "", "Notepad lost focus after opening a new blank tab.")
            obs = self.observe_uia(
                locked_pid=fg.pid,
                locked_hwnd=fg.hwnd,
                locked_tab_name="",
                allowed_saved_basenames=(),
                active_app_key="notepad",
            )
            tab_cand = (obs.active_tab_title or obs.window_title or "").strip()
            if not (is_allowed_tab_label(tab_cand, "Untitled", ()) and obs.document_is_blank):
                return (
                    False, 0, 0, "",
                    "Could not verify a brand-new blank Notepad tab. Refusing to read or modify existing tabs.",
                )

        locked_tab = re.sub(
            r"\.\s*(?:Unmodified|Modified)\.?$",
            "",
            (obs.active_tab_title or "Untitled").lstrip("*").strip(),
            flags=re.IGNORECASE,
        ).strip() or "Untitled"
        self.last_locked_tab_rid = obs.active_tab_rid or ""
        return (True, obs.hwnd or fg.hwnd, obs.pid or fg.pid, locked_tab, "")

    def observe_uia(
        self,
        *,
        locked_pid: int | None,
        locked_hwnd: int | None,
        locked_tab_name: str,
        allowed_saved_basenames: Iterable[str],
        allowed_unsaved_labels: Iterable[str] = (),
        locked_tab_rid: str = "",
        active_app_key: str = "notepad",
        allowed_apps: Iterable[str] = DEFAULT_ALLOWED_APPS,
    ) -> ScreenObservation:
        app_key = normalize_app_key(active_app_key or "notepad")
        allowed_list: list[str] = []
        if app_key == "notepad" and locked_tab_name:
            allowed_list.append(locked_tab_name)
            if locked_tab_name.strip().lower() in {"untitled", "notepad", "new tab"}:
                allowed_list.extend(["untitled", "notepad", "new tab"])
            for u in allowed_unsaved_labels:
                if u:
                    allowed_list.append(u)
            for b in allowed_saved_basenames:
                if b:
                    allowed_list.append(b)
                    allowed_list.append(Path(b).stem)

        data = self._run_uia_ps(
            mode="observe",
            locked_pid=locked_pid,
            locked_hwnd=locked_hwnd,
            allowed_tabs=allowed_list if (app_key == "notepad" and locked_tab_name) else (),
            locked_tab_rid=locked_tab_rid if app_key == "notepad" else "",
            active_app_key=app_key,
            timeout=12.0,
        )
        obs = ScreenObservation(observed_at=time.time(), observation_mode="uia", app_key=app_key)
        obs.hwnd = int(data.get("hwnd") or 0)
        obs.pid = int(data.get("pid") or 0)
        obs.process_name = str(data.get("process_name") or "")
        obs.window_class = str(data.get("window_class") or "")
        obs.window_title = str(data.get("window_title") or "")
        obs.active_tab_title = str(data.get("active_tab_title") or "")
        obs.active_tab_rid = str(data.get("active_tab_rid") or "")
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
            allowed_unsaved_labels=allowed_unsaved_labels,
            locked_tab_rid=locked_tab_rid,
            active_app_key=app_key,
            allowed_apps=allowed_apps,
        )
        return obs

    def verify_before_type(
        self, *, locked_pid: int, locked_hwnd: int, active_app_key: str = "notepad"
    ) -> tuple[bool, str, UIAElementInfo | None]:
        data = self._run_uia_ps(
            mode="verify_type",
            locked_pid=locked_pid,
            locked_hwnd=locked_hwnd,
            active_app_key=active_app_key,
            timeout=10.0,
        )
        if not data.get("ok"):
            return (False, str(data.get("error") or "focus_verification_failed"), None)
        fe = _parse_uia_el(data.get("focused_element"))
        if fe is None:
            return (False, "focused_element_unknown", None)
        if fe.is_password:
            return (False, "password_field", fe)
        return (True, "ok", fe)

    def read_focused_text(
        self, *, locked_pid: int, locked_hwnd: int, active_app_key: str = "notepad"
    ) -> tuple[bool, str, str]:
        """Read text strictly from the focused non-password element for verification."""
        if sys.platform != "win32":
            return (False, "", "windows_only")
        env = os.environ.copy()
        env["OLIRM_LOCKED_PID"] = str(int(locked_pid))
        env["OLIRM_ALLOWED_PROCS"] = _proc_list_env(active_app_key)
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", _UIA_READ_FOCUSED_TEXT_PS],
                env=env,
                capture_output=True,
                text=True,
                timeout=12.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            raw = (proc.stdout or "").strip()
            if not raw:
                return (False, "", "uia_empty_output")
            data = json.loads(raw)
            if not isinstance(data, dict) or not data.get("ok"):
                return (False, "", str((data or {}).get("error") or "uia_unreadable"))
            return (True, str(data.get("text") or ""), "ok")
        except Exception as exc:
            logger.debug("Olirm Control read_focused_text failed (%s)", type(exc).__name__)
            return (False, "", type(exc).__name__)

    def capture_window_screenshot_fallback(
        self,
        *,
        hwnd: int,
        window_rect: tuple[int, int, int, int],
        locked_pid: int,
        active_app_key: str = "notepad",
    ) -> bytes | None:
        if sys.platform != "win32":
            return None
        fg = self.get_foreground_info()
        if fg.process_name.lower() not in _allowed_procs_for_app(active_app_key) or fg.pid != locked_pid:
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
        env["OLIRM_CAPTURE_PATH"] = str(tmp_path)
        env["OLIRM_CAPTURE_MAX_WIDTH"] = "1280"
        try:
            subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", _CAPTURE_RECT_PS],
                env=env,
                capture_output=True,
                timeout=8.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if tmp_path.exists():
                return tmp_path.read_bytes()
        except Exception as exc:
            logger.debug("Olirm Control screenshot fallback failed (%s)", type(exc).__name__)
        finally:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
        return None

    def execute_invoke_control(
        self,
        *,
        name: str,
        control_type: str = "",
        automation_id: str = "",
        locked_pid: int,
        active_app_key: str = "notepad",
    ) -> tuple[bool, str]:
        """Invoke a UIA control directly via InvokePattern (DPI-independent, fail-closed)."""
        if sys.platform != "win32":
            return (False, "windows_only")
        if not name and not automation_id:
            return (False, "missing_target_name")
        env = os.environ.copy()
        env["OLIRM_LOCKED_PID"] = str(int(locked_pid))
        env["OLIRM_ALLOWED_PROCS"] = _proc_list_env(active_app_key)
        env["OLIRM_TARGET_NAME"] = str(name or "")
        env["OLIRM_TARGET_TYPE"] = str(control_type or "")
        env["OLIRM_TARGET_AID"] = str(automation_id or "")
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", _UIA_INVOKE_CONTROL_PS],
                env=env,
                capture_output=True,
                text=True,
                timeout=12.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            raw = (proc.stdout or "").strip()
            if not raw:
                return (False, "uia_empty_output")
            data = json.loads(raw)
            if isinstance(data, dict) and data.get("ok"):
                return (True, "ok")
            return (False, str((data or {}).get("error") or "invoke_failed"))
        except Exception as exc:
            logger.debug("Olirm Control UIA Invoke failed (%s)", type(exc).__name__)
            return (False, type(exc).__name__)

    def execute_click(self, x: int, y: int) -> tuple[bool, str]:
        try:
            from pynput.mouse import Button, Controller as MouseController

            mouse = MouseController()
            mouse.position = (int(x), int(y))
            time.sleep(0.04)
            mouse.click(Button.left, 1)
            return (True, "ok")
        except Exception as exc:
            return (False, type(exc).__name__)

    def _send_unicode_fallback(
        self,
        text: str,
        *,
        locked_pid: int,
        stop_event: threading.Event,
        chunk_delay: float = 0.02,
        active_app_key: str = "notepad",
    ) -> tuple[bool, int, str]:
        allowed_procs = _allowed_procs_for_app(active_app_key)
        input_keyboard = 1
        keyeventf_keyup = 0x0002
        keyeventf_unicode = 0x0004
        vk_return = 0x0D

        class _KEYBDINPUT(ctypes.Structure):
            _fields_ = [
                ("wVk", wintypes.WORD),
                ("wScan", wintypes.WORD),
                ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD),
                ("dwExtraInfo", ctypes.c_size_t),
            ]

        class _MOUSEINPUT(ctypes.Structure):
            _fields_ = [
                ("dx", wintypes.LONG),
                ("dy", wintypes.LONG),
                ("mouseData", wintypes.DWORD),
                ("dwFlags", wintypes.DWORD),
                ("time", wintypes.DWORD),
                ("dwExtraInfo", ctypes.c_size_t),
            ]

        class _HARDWAREINPUT(ctypes.Structure):
            _fields_ = [
                ("uMsg", wintypes.DWORD),
                ("wParamL", wintypes.WORD),
                ("wParamH", wintypes.WORD),
            ]

        class _INPUT_UNION(ctypes.Union):
            _fields_ = [
                ("mi", _MOUSEINPUT),
                ("ki", _KEYBDINPUT),
                ("hi", _HARDWAREINPUT),
            ]

        class _INPUT(ctypes.Structure):
            _fields_ = [("type", wintypes.DWORD), ("union", _INPUT_UNION)]

        user32 = ctypes.windll.user32
        typed = 0
        for ch in text:
            if stop_event.is_set():
                return (False, typed, "stopped")
            fg = self.get_foreground_info()
            if fg.process_name.lower() not in allowed_procs or fg.pid != locked_pid:
                return (False, typed, "focus_lost")
            if ch == "\n":
                evs = [
                    _INPUT(type=input_keyboard, union=_INPUT_UNION(ki=_KEYBDINPUT(wVk=vk_return, wScan=0, dwFlags=0, time=0, dwExtraInfo=0))),
                    _INPUT(type=input_keyboard, union=_INPUT_UNION(ki=_KEYBDINPUT(wVk=vk_return, wScan=0, dwFlags=keyeventf_keyup, time=0, dwExtraInfo=0))),
                ]
            else:
                u16 = ch.encode("utf-16-le")
                units = [int.from_bytes(u16[i : i + 2], "little") for i in range(0, len(u16), 2)]
                evs = []
                for u in units:
                    evs.append(_INPUT(type=input_keyboard, union=_INPUT_UNION(ki=_KEYBDINPUT(wVk=0, wScan=u, dwFlags=keyeventf_unicode, time=0, dwExtraInfo=0))))
                    evs.append(_INPUT(type=input_keyboard, union=_INPUT_UNION(ki=_KEYBDINPUT(wVk=0, wScan=u, dwFlags=keyeventf_unicode | keyeventf_keyup, time=0, dwExtraInfo=0))))
            arr = (_INPUT * len(evs))(*evs)
            user32.SendInput(len(evs), arr, ctypes.sizeof(_INPUT))
            typed += 1
            if chunk_delay > 0 and stop_event.wait(chunk_delay):
                return (False, typed, "stopped")
        return (True, typed, "ok")

    def execute_type(
        self,
        text: str,
        *,
        locked_pid: int,
        stop_event: threading.Event,
        chunk_size: int = 8,
        chunk_delay: float = 0.02,
        append: bool = True,
        active_app_key: str = "notepad",
    ) -> tuple[bool, int, str]:
        """Type via UIA ValuePattern.SetValue first (exact, layout-independent), with SendInput fallback."""
        if stop_event.is_set():
            return (False, 0, "stopped")
        if sys.platform != "win32":
            return (False, 0, "windows_only")

        fg = self.get_foreground_info()
        if fg.process_name.lower() not in _allowed_procs_for_app(active_app_key) or fg.pid != locked_pid:
            return (False, 0, "focus_lost")

        norm = normalize_line_endings(text)
        env = os.environ.copy()
        env["OLIRM_LOCKED_PID"] = str(int(locked_pid))
        env["OLIRM_ALLOWED_PROCS"] = _proc_list_env(active_app_key)
        env["OLIRM_APPEND_MODE"] = "1" if append else "0"
        env["OLIRM_TEXT_B64"] = base64.b64encode(norm.encode("utf-8")).decode("ascii")
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", _UIA_SET_VALUE_PS],
                env=env,
                capture_output=True,
                text=True,
                timeout=12.0,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            raw = (proc.stdout or "").strip()
            if raw:
                data = json.loads(raw)
                if isinstance(data, dict) and data.get("ok"):
                    return (True, len(norm), "ok")
                err_code = str((data or {}).get("error") or "set_value_failed")
                if err_code in {"foreign_process", "pid_mismatch", "password_field", "focused_element_unknown"}:
                    return (False, 0, "focus_lost" if err_code in {"foreign_process", "pid_mismatch"} else err_code)
        except Exception as exc:
            logger.debug("UIA SetValue exception (%s); trying SendInput fallback", type(exc).__name__)

        return self._send_unicode_fallback(
            norm,
            locked_pid=locked_pid,
            stop_event=stop_event,
            chunk_delay=max(0.015, float(chunk_delay)),
            active_app_key=active_app_key,
        )

    def execute_shortcut(self, keys: str) -> tuple[bool, str]:
        sc = normalize_shortcut(keys)
        parts = [p for p in sc.split("+") if p]
        if not parts:
            return (False, "empty_shortcut")
        try:
            from pynput.keyboard import Controller as KeyController, Key

            special = {
                "ctrl": Key.ctrl, "alt": Key.alt, "shift": Key.shift, "win": Key.cmd,
                "enter": Key.enter, "tab": Key.tab, "esc": Key.esc, "space": Key.space,
                "backspace": Key.backspace, "delete": Key.delete,
                "home": Key.home, "end": Key.end,
                "up": Key.up, "down": Key.down, "left": Key.left, "right": Key.right,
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
