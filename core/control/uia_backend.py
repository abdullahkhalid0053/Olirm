"""Windows UI Automation-first allowlisted desktop backend for Olirm Control (Stage 1)."""

from __future__ import annotations

import atexit
import base64
import ctypes
from ctypes import wintypes
from dataclasses import dataclass
import json
import logging
import os
from pathlib import Path
import queue
import re
import secrets
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any, Iterable, Protocol

from core.control.models import (
    ALLOWED_APP_SPECS,
    DEFAULT_ALLOWED_APPS,
    AllowedAppSpec,
    ScreenObservation,
    UIAElementInfo,
    WindowContextKind,
)
from core.control.policy import (
    classify_window_context,
    is_allowed_tab_label,
    is_blocked_app_or_window,
    is_trusted_app_exe_path,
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
    exe_path: str = ""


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

    def focus_save_filename_edit(
        self, *, locked_pid: int, locked_hwnd: int
    ) -> tuple[bool, str, str]: ...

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


def _allowed_procs_for_app(
    app_key: str, extra_app_specs: dict[str, AllowedAppSpec] | None = None
) -> frozenset[str]:
    norm = normalize_app_key(app_key or "notepad")
    spec = ALLOWED_APP_SPECS.get(norm)
    if spec is None and extra_app_specs:
        spec = extra_app_specs.get(norm)
    return spec.process_names if spec else frozenset({"notepad", "notepad.exe"})


def _proc_list_env(
    app_key: str, extra_app_specs: dict[str, AllowedAppSpec] | None = None
) -> str:
    return "|".join(sorted(p.removesuffix(".exe") for p in _allowed_procs_for_app(app_key, extra_app_specs)))


# Persistent private stdin/stdout JSON-lines UIA helper (ZERO network ports, token-authenticated, Job-bound).
_UIA_PERSISTENT_WORKER_PS = r"""
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class OlirmUiaNative {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [DllImport("user32.dll")] public static extern int GetWindowLongW(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, StringBuilder lParam);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, string lParam);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool QueryFullProcessImageNameW(IntPtr hProcess, int flags, StringBuilder sb, ref int size);
    public static string GetExePath(uint pid) {
        if (pid == 0) return "";
        IntPtr h = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
        if (h == IntPtr.Zero) return "";
        try {
            var sb = new StringBuilder(1024);
            int sz = sb.Capacity;
            if (QueryFullProcessImageNameW(h, 0, sb, ref sz) && sz > 0) return sb.ToString(0, sz);
            return "";
        } finally {
            CloseHandle(h);
        }
    }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@

$expectedToken = [string]$env:OLIRM_HELPER_TOKEN
if (-not $expectedToken -or $expectedToken.Length -lt 16) { exit 2 }

function Write-Reply($obj) {
    $json = $obj | ConvertTo-Json -Depth 5 -Compress
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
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

function Get-FgChecked($req) {
    $lockedPid = 0
    if ($req.locked_pid) { $lockedPid = [int]$req.locked_pid }
    $allowedRaw = if ($req.allowed_procs) { [string]$req.allowed_procs } else { 'notepad' }
    $allowedProcs = @($allowedRaw.Split('|') | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })
    $hwnd = [OlirmUiaNative]::GetForegroundWindow()
    if ($hwnd -eq [IntPtr]::Zero) {
        return @{ ok = $false; error = 'no_foreground_window' }
    }
    [uint32]$winPid = 0
    [void][OlirmUiaNative]::GetWindowThreadProcessId($hwnd, [ref]$winPid)
    $procName = ''
    try {
        $p = Get-Process -Id $winPid -ErrorAction SilentlyContinue
        if ($p) { $procName = [string]$p.ProcessName }
    } catch {}
    $exePath = ''
    try { $exePath = [OlirmUiaNative]::GetExePath($winPid) } catch {}
    $clsSb = New-Object System.Text.StringBuilder 256
    [void][OlirmUiaNative]::GetClassNameW($hwnd, $clsSb, 256)
    $winClass = $clsSb.ToString()
    $rectObj = New-Object OlirmUiaNative+RECT
    [void][OlirmUiaNative]::GetWindowRect($hwnd, [ref]$rectObj)
    $winRect = @([int]$rectObj.Left, [int]$rectObj.Top, [int]$rectObj.Right, [int]$rectObj.Bottom)
    $procBase = $procName.ToLowerInvariant() -replace '\.exe$', ''
    if ($allowedProcs -notcontains $procBase) {
        return @{
            ok = $false; hwnd = [int64]$hwnd; pid = [int]$winPid
            process_name = $procName; exe_path = $exePath; window_class = $winClass; window_rect = $winRect
            error = 'foreign_process'
        }
    }
    if (($lockedPid -gt 0) -and ([int]$winPid -ne $lockedPid)) {
        return @{
            ok = $false; hwnd = [int64]$hwnd; pid = [int]$winPid
            process_name = $procName; exe_path = $exePath; window_class = $winClass; window_rect = $winRect
            error = 'pid_mismatch'
        }
    }
    return @{
        ok = $true; hwnd = $hwnd; pid = [int]$winPid; locked_pid = $lockedPid
        process_name = $procName; exe_path = $exePath; window_class = $winClass; window_rect = $winRect
    }
}

Write-Reply ([PSCustomObject]@{ ready = $true; pid = [int]$PID })

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $trimmed = $line.Trim()
    if (-not $trimmed) { continue }
    $req = $null
    try {
        $req = $trimmed | ConvertFrom-Json
    } catch {
        Write-Reply ([PSCustomObject]@{ ok = $false; error = 'invalid_json' })
        continue
    }
    $tok = [string]$req.token
    if ($tok -ne $expectedToken) {
        Write-Reply ([PSCustomObject]@{ ok = $false; error = 'unauthorized' })
        continue
    }
    $op = [string]$req.op
    if ($op -eq 'shutdown') {
        Write-Reply ([PSCustomObject]@{ ok = $true; shutting_down = $true })
        break
    }
    if ($op -eq 'ping') {
        Write-Reply ([PSCustomObject]@{ ok = $true; pid = [int]$PID; pong = $true })
        continue
    }

    $fg = Get-FgChecked $req
    if (-not $fg.ok) {
        Write-Reply ([PSCustomObject]$fg)
        continue
    }
    $hwnd = $fg.hwnd
    $winPid = $fg.pid
    $lockedPid = $fg.locked_pid
    $procName = $fg.process_name
    $winClass = $fg.window_class
    $winRect = $fg.window_rect
    $exePath = [string]$fg.exe_path

    if ($op -eq 'observe' -or $op -eq 'verify_type') {
        $focusedEl = $null
        try {
            $fe = [System.Windows.Automation.AutomationElement]::FocusedElement
            if ($fe -ne $null) { $focusedEl = Convert-El $fe 0 }
        } catch {}
        if ($op -eq 'verify_type') {
            Write-Reply ([PSCustomObject]@{
                ok = $true; hwnd = [int64]$hwnd; pid = [int]$winPid
                process_name = $procName; exe_path = $exePath; window_class = $winClass
                focused_element = $focusedEl
            })
            continue
        }
        $lockedHwnd = [int64]0
        if ($req.locked_hwnd) { $lockedHwnd = [int64]$req.locked_hwnd }
        $skipTabCheck = [bool]$req.skip_tab_check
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
            $lockedTabRid = [string]$req.locked_tab_rid
            if (-not $isDialogWin -and $lockedTabRid -and $activeTabRid -and ($activeTabRid -ne $lockedTabRid)) {
                Write-Reply ([PSCustomObject]@{
                    ok = $true; hwnd = [int64]$hwnd; pid = [int]$winPid
                    process_name = $procName; window_class = $winClass; window_title = $winTitle
                    active_tab_title = $activeTab; active_tab_rid = $activeTabRid; window_rect = $winRect
                    focused_element = $focusedEl; controls = @()
                    document_text_preview = ''; document_is_blank = $false; tab_blocked = $true
                })
                continue
            }
            $allowedRaw = [string]$req.allowed_tabs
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
                    Write-Reply ([PSCustomObject]@{
                        ok = $true; hwnd = [int64]$hwnd; pid = [int]$winPid
                        process_name = $procName; window_class = $winClass; window_title = $winTitle
                        active_tab_title = $activeTab; active_tab_rid = $activeTabRid; window_rect = $winRect
                        focused_element = $focusedEl; controls = @()
                        document_text_preview = ''; document_is_blank = $false; tab_blocked = $true
                    })
                    continue
                }
            }
        }
        $controls = @()
        $docPreview = ''
        $docIsBlank = $false
        $foundDoc = $false
        $calcResults = ''
        $calcExpr = ''
        if ($root -ne $null) {
            $wanted = @('Document','Edit','Button','CheckBox','RadioButton','ComboBox','ListItem','SplitButton','Text')
            $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
            $idx = 1
            foreach ($el in $all) {
                if ($idx -gt 80) { break }
                try {
                    if ($el.Current.IsOffscreen) { continue }
                    $ct = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\.', ''
                    $clsCur = [string]$el.Current.ClassName
                    $aidCur = [string]$el.Current.AutomationId
                    $isSaveFnEdit = ($winClass -eq '#32770') -and ($clsCur -eq 'Edit') -and ($aidCur -eq '1001')
                    if (($wanted -notcontains $ct) -and (-not $isSaveFnEdit)) { continue }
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
                    } elseif ($converted.automation_id -eq 'CalculatorResults') {
                        $calcResults = [string]$converted.name
                        $docPreview = $calcResults
                        $docIsBlank = ([string]::IsNullOrWhiteSpace($docPreview))
                        $foundDoc = $true
                    } elseif ($converted.automation_id -eq 'CalculatorExpression') {
                        $calcExpr = [string]$converted.name
                    }
                } catch {}
            }
            if ($calcResults -and $calcExpr) {
                $docPreview = "$calcResults | $calcExpr"
            }
        }
        Write-Reply ([PSCustomObject]@{
            ok = $true; hwnd = [int64]$hwnd; pid = [int]$winPid
            process_name = $procName; exe_path = $exePath; window_class = $winClass; window_title = $winTitle
            active_tab_title = $activeTab; active_tab_rid = $activeTabRid; window_rect = $winRect
            focused_element = $focusedEl; controls = $controls
            document_text_preview = $docPreview; document_is_blank = $docIsBlank; tab_blocked = $false
        })
        continue
    }

    if ($op -eq 'focus_save_filename_edit') {
        if ($winClass -ne '#32770') {
            Write-Reply ([PSCustomObject]@{ ok = $false; error = 'not_save_dialog' })
            continue
        }
        $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
        if ($root -eq $null) { Write-Reply ([PSCustomObject]@{ ok = $false; error = 'no_root' }); continue }
        # Windows 11 Notepad reports #32770 File name Edit (aid=1001) as ControlType=Pane, ClassName=Edit.
        $editCond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ClassNameProperty,
            'Edit'
        )
        $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)
        $targetEdit = $null
        foreach ($ed in $edits) {
            try {
                if ([string]$ed.Current.AutomationId -eq '1001') { $targetEdit = $ed; break }
            } catch {}
        }
        if ($targetEdit -eq $null) {
            foreach ($ed in $edits) {
                try {
                    if (([string]$ed.Current.Name -match '(?i)file\s*name') -and ([string]$ed.Current.ClassName -eq 'Edit')) {
                        $targetEdit = $ed; break
                    }
                } catch {}
            }
        }
        if ($targetEdit -eq $null) { Write-Reply ([PSCustomObject]@{ ok = $false; error = 'filename_edit_not_found' }); continue }
        if ([bool]$targetEdit.Current.IsPassword) { Write-Reply ([PSCustomObject]@{ ok = $false; error = 'password_field' }); continue }
        $edHwndVal = [int64]$targetEdit.Current.NativeWindowHandle
        if ($edHwndVal -gt 0) {
            $edHwnd = [IntPtr]$edHwndVal
            [uint32]$edPid = 0
            [void][OlirmUiaNative]::GetWindowThreadProcessId($edHwnd, [ref]$edPid)
            if (($lockedPid -gt 0) -and ([int]$edPid -ne $lockedPid)) {
                Write-Reply ([PSCustomObject]@{ ok = $false; error = 'pid_mismatch' })
                continue
            }
            $edStyle = [OlirmUiaNative]::GetWindowLongW($edHwnd, -16)
            if (($edStyle -band 0x0020) -ne 0) {
                Write-Reply ([PSCustomObject]@{ ok = $false; error = 'password_field' })
                continue
            }
        }
        try { $targetEdit.SetFocus() } catch {}
        $curTxt = ''
        $vp = $null
        if ($targetEdit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
            $curTxt = [string]$vp.Current.Value
        } elseif ($edHwndVal -gt 0) {
            $edHwnd = [IntPtr]$edHwndVal
            $len = [int][OlirmUiaNative]::SendMessageW($edHwnd, 0x000E, [IntPtr]::Zero, [IntPtr]::Zero)
            if ($len -ge 0 -and $len -le 4096) {
                $cap = $len + 1
                $sb = New-Object System.Text.StringBuilder $cap
                [void][OlirmUiaNative]::SendMessageW($edHwnd, 0x000D, [IntPtr]$cap, $sb)
                $curTxt = $sb.ToString()
            }
        }
        Write-Reply ([PSCustomObject]@{ ok = $true; text = $curTxt; focused_element = (Convert-El $targetEdit 0) })
        continue
    }

    if ($op -eq 'read_focused_text') {
        $fe = $null
        try { $fe = [System.Windows.Automation.AutomationElement]::FocusedElement } catch {}
        if ($fe -eq $null) { Write-Reply ([PSCustomObject]@{ ok = $false; error = 'focused_element_unknown' }); continue }
        if ([bool]$fe.Current.IsPassword) { Write-Reply ([PSCustomObject]@{ ok = $false; error = 'password_field' }); continue }
        $targetEl = $fe
        $tp = $null; $vp = $null
        if (-not $targetEl.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp) -and
            -not $targetEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
            $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
            if ($root -ne $null) {
                $docCond = New-Object System.Windows.Automation.PropertyCondition(
                    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                    [System.Windows.Automation.ControlType]::Document
                )
                $docEl = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $docCond)
                if ($docEl -ne $null -and -not [bool]$docEl.Current.IsPassword) { $targetEl = $docEl }
            }
        }
        $tp = $null
        if ($targetEl.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp)) {
            Write-Reply ([PSCustomObject]@{ ok = $true; text = [string]$tp.DocumentRange.GetText(100000); source = 'text_pattern' })
            continue
        }
        $vp = $null
        if ($targetEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
            Write-Reply ([PSCustomObject]@{ ok = $true; text = [string]$vp.Current.Value; source = 'value_pattern' })
            continue
        }
        $feClass = ''; $feHwndVal = 0
        try { $feClass = [string]$fe.Current.ClassName; $feHwndVal = [int64]$fe.Current.NativeWindowHandle } catch {}
        if (($feClass -eq 'Edit') -and ($feHwndVal -gt 0)) {
            $feHwnd = [IntPtr]$feHwndVal
            [uint32]$fePid = 0
            [void][OlirmUiaNative]::GetWindowThreadProcessId($feHwnd, [ref]$fePid)
            if (($lockedPid -eq 0) -or ([int]$fePid -eq $lockedPid)) {
                $style = [OlirmUiaNative]::GetWindowLongW($feHwnd, -16)
                if (($style -band 0x0020) -ne 0) {
                    Write-Reply ([PSCustomObject]@{ ok = $false; error = 'password_field' })
                    continue
                }
                $len = [int][OlirmUiaNative]::SendMessageW($feHwnd, 0x000E, [IntPtr]::Zero, [IntPtr]::Zero)
                if ($len -ge 0 -and $len -le 4096) {
                    $cap = $len + 1
                    $sb = New-Object System.Text.StringBuilder $cap
                    [void][OlirmUiaNative]::SendMessageW($feHwnd, 0x000D, [IntPtr]$cap, $sb)
                    Write-Reply ([PSCustomObject]@{ ok = $true; text = $sb.ToString(); source = 'win32_wm_gettext' })
                    continue
                }
            }
        }
        Write-Reply ([PSCustomObject]@{ ok = $false; error = 'uia_unreadable' })
        continue
    }

    if ($op -eq 'set_value') {
        $appendMode = [bool]$req.append_mode
        $b64 = [string]$req.text_b64
        $newText = ''
        try {
            $bytes = [System.Convert]::FromBase64String($b64)
            $newText = [System.Text.Encoding]::UTF8.GetString($bytes)
        } catch {
            Write-Reply ([PSCustomObject]@{ ok = $false; error = 'invalid_text_payload' })
            continue
        }
        $fe = $null
        try { $fe = [System.Windows.Automation.AutomationElement]::FocusedElement } catch {}
        if ($fe -eq $null) { Write-Reply ([PSCustomObject]@{ ok = $false; error = 'focused_element_unknown' }); continue }
        if ([bool]$fe.Current.IsPassword) { Write-Reply ([PSCustomObject]@{ ok = $false; error = 'password_field' }); continue }
        $targetEl = $fe
        $vp = $null
        if (-not $targetEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp) -and $appendMode) {
            $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
            if ($root -ne $null) {
                $docCond = New-Object System.Windows.Automation.PropertyCondition(
                    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                    [System.Windows.Automation.ControlType]::Document
                )
                $docEl = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $docCond)
                if ($docEl -ne $null -and -not [bool]$docEl.Current.IsPassword) { $targetEl = $docEl }
            }
        }
        $vp = $null
        if (-not $targetEl.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
            # Do NOT use WM_SETTEXT in Save As (#32770): IFileSaveDialog ignores WM_SETTEXT for its
            # internal commit path unless notified via real keyboard input, which could save to the default folder!
            Write-Reply ([PSCustomObject]@{ ok = $false; error = 'value_pattern_unavailable' })
            continue
        }
        if ([bool]$vp.Current.IsReadOnly) { Write-Reply ([PSCustomObject]@{ ok = $false; error = 'control_read_only' }); continue }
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
            Write-Reply ([PSCustomObject]@{ ok = $true; chars = $newText.Length; method = 'uia_value_pattern' })
        } catch {
            Write-Reply ([PSCustomObject]@{ ok = $false; error = 'set_value_failed' })
        }
        continue
    }

    if ($op -eq 'invoke_control') {
        $targetName = [string]$req.name
        $targetAid = [string]$req.automation_id
        if (-not $targetName -and -not $targetAid) {
            Write-Reply ([PSCustomObject]@{ ok = $false; error = 'missing_target_name' })
            continue
        }
        $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
        if ($root -eq $null) { Write-Reply ([PSCustomObject]@{ ok = $false; error = 'no_root' }); continue }
        $conds = New-Object System.Collections.Generic.List[System.Windows.Automation.Condition]
        if ($targetName) {
            $conds.Add((New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $targetName)))
        }
        if ($targetAid) {
            $conds.Add((New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, $targetAid)))
        }
        $searchCond = if ($conds.Count -eq 1) { $conds[0] } else { New-Object System.Windows.Automation.AndCondition($conds.ToArray()) }
        $el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $searchCond)
        if ($el -eq $null) { Write-Reply ([PSCustomObject]@{ ok = $false; error = 'control_not_found' }); continue }
        if ([bool]$el.Current.IsPassword) { Write-Reply ([PSCustomObject]@{ ok = $false; error = 'password_field' }); continue }
        $inv = $null
        if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$inv)) {
            $inv.Invoke()
            Write-Reply ([PSCustomObject]@{ ok = $true; method = 'uia_invoke' })
            continue
        }
        $tog = $null
        if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$tog)) {
            $tog.Toggle()
            Write-Reply ([PSCustomObject]@{ ok = $true; method = 'uia_toggle' })
            continue
        }
        $sel = $null
        if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$sel)) {
            $sel.Select()
            Write-Reply ([PSCustomObject]@{ ok = $true; method = 'uia_select' })
            continue
        }
        Write-Reply ([PSCustomObject]@{ ok = $false; error = 'invoke_pattern_unavailable' })
        continue
    }

    Write-Reply ([PSCustomObject]@{ ok = $false; error = 'unknown_op' })
}
"""


def _bind_process_to_kill_on_close_job(proc_pid: int) -> int:
    """Bind child process to a Windows Job Object with KILL_ON_JOB_CLOSE so it always exits with Olirm."""
    if sys.platform != "win32" or not proc_pid:
        return 0
    try:
        kernel32 = ctypes.windll.kernel32
        kernel32.CreateJobObjectW.restype = ctypes.c_void_p
        kernel32.OpenProcess.restype = ctypes.c_void_p
        job = kernel32.CreateJobObjectW(None, None)
        if not job:
            return 0

        class _IO_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("ReadOperationCount", ctypes.c_uint64),
                ("WriteOperationCount", ctypes.c_uint64),
                ("OtherOperationCount", ctypes.c_uint64),
                ("ReadTransferCount", ctypes.c_uint64),
                ("WriteTransferCount", ctypes.c_uint64),
                ("OtherTransferCount", ctypes.c_uint64),
            ]

        class _JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("PerProcessUserTimeLimit", ctypes.c_int64),
                ("PerJobUserTimeLimit", ctypes.c_int64),
                ("LimitFlags", wintypes.DWORD),
                ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t),
                ("ActiveProcessLimit", wintypes.DWORD),
                ("Affinity", ctypes.c_size_t),
                ("PriorityClass", wintypes.DWORD),
                ("SchedulingClass", wintypes.DWORD),
            ]

        class _JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("BasicLimitInformation", _JOBOBJECT_BASIC_LIMIT_INFORMATION),
                ("IoInfo", _IO_COUNTERS),
                ("ProcessMemoryLimit", ctypes.c_size_t),
                ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t),
                ("PeakJobMemoryUsed", ctypes.c_size_t),
            ]

        info = _JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        ok_set = kernel32.SetInformationJobObject(
            ctypes.c_void_p(job),
            9,  # JobObjectExtendedLimitInformation
            ctypes.byref(info),
            ctypes.sizeof(info),
        )
        if not ok_set:
            kernel32.CloseHandle(ctypes.c_void_p(job))
            return 0
        hproc = kernel32.OpenProcess(0x0101, False, int(proc_pid))  # PROCESS_TERMINATE | PROCESS_SET_QUOTA
        if not hproc:
            kernel32.CloseHandle(ctypes.c_void_p(job))
            return 0
        ok_assign = kernel32.AssignProcessToJobObject(ctypes.c_void_p(job), ctypes.c_void_p(hproc))
        kernel32.CloseHandle(ctypes.c_void_p(hproc))
        if not ok_assign:
            kernel32.CloseHandle(ctypes.c_void_p(job))
            return 0
        return int(job)
    except Exception:
        return 0


class PersistentUIAWorker:
    """Private anonymous-pipe persistent UIA helper (zero network ports, token-checked, Job-bound)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: subprocess.Popen[str] | None = None
        self._job_handle: int = 0
        self._token: str = ""
        self._reply_q: queue.Queue[str | None] = queue.Queue()
        self._reader_thread: threading.Thread | None = None
        self._closed = False
        atexit.register(self.close)

    @property
    def pid(self) -> int:
        p = self._proc
        return int(p.pid) if (p is not None and p.poll() is None) else 0

    def is_alive(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def _start_locked(self) -> bool:
        if sys.platform != "win32":
            return False
        if self.is_alive():
            return True
        self._cleanup_locked()
        self._token = secrets.token_hex(32)
        env = os.environ.copy()
        env["OLIRM_HELPER_TOKEN"] = self._token
        self._reply_q = queue.Queue()
        try:
            proc = subprocess.Popen(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", _UIA_PERSISTENT_WORKER_PS],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env=env,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                close_fds=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except Exception as exc:
            logger.debug("PersistentUIAWorker spawn failed (%s)", type(exc).__name__)
            return False

        self._proc = proc
        self._job_handle = _bind_process_to_kill_on_close_job(proc.pid)

        def _reader(stream: Any, q: queue.Queue[str | None]) -> None:
            try:
                for line in stream:
                    q.put(line)
            except Exception:
                pass
            finally:
                q.put(None)

        rt = threading.Thread(
            target=_reader,
            args=(proc.stdout, self._reply_q),
            name="olirm-uia-helper-reader",
            daemon=True,
        )
        rt.start()
        self._reader_thread = rt

        try:
            ready_line = self._reply_q.get(timeout=15.0)
            if not ready_line:
                self._cleanup_locked()
                return False
            ready_data = json.loads(ready_line.strip())
            if not isinstance(ready_data, dict) or not ready_data.get("ready"):
                self._cleanup_locked()
                return False
        except Exception:
            self._cleanup_locked()
            return False
        self._closed = False
        return True

    def request(self, payload: dict[str, Any], *, timeout: float = 10.0) -> dict[str, Any]:
        if sys.platform != "win32":
            return {"ok": False, "error": "windows_only"}
        with self._lock:
            for attempt in range(2):
                if not self._start_locked():
                    return {"ok": False, "error": "uia_helper_start_failed"}
                proc = self._proc
                if proc is None or proc.stdin is None:
                    return {"ok": False, "error": "uia_helper_pipe_closed"}
                msg = dict(payload)
                msg.setdefault("token", self._token)
                try:
                    # Drain any stale line before sending
                    while not self._reply_q.empty():
                        try:
                            self._reply_q.get_nowait()
                        except queue.Empty:
                            break
                    proc.stdin.write(json.dumps(msg, ensure_ascii=False) + "\n")
                    proc.stdin.flush()
                    reply_line = self._reply_q.get(timeout=timeout)
                    if reply_line is None:
                        self._cleanup_locked()
                        if attempt == 0:
                            continue
                        return {"ok": False, "error": "uia_helper_exited"}
                    raw = reply_line.strip()
                    if not raw:
                        return {"ok": False, "error": "uia_empty_output"}
                    data = json.loads(raw)
                    return data if isinstance(data, dict) else {"ok": False, "error": "uia_invalid_json"}
                except queue.Empty:
                    self._cleanup_locked()
                    return {"ok": False, "error": "uia_helper_timeout"}
                except Exception as exc:
                    self._cleanup_locked()
                    if attempt == 0:
                        continue
                    return {"ok": False, "error": type(exc).__name__}
            return {"ok": False, "error": "uia_helper_failed"}

    def _cleanup_locked(self) -> None:
        proc = self._proc
        self._proc = None
        if proc is not None:
            try:
                if proc.stdin and not proc.stdin.closed:
                    try:
                        proc.stdin.write(json.dumps({"op": "shutdown", "token": self._token}) + "\n")
                        proc.stdin.flush()
                    except Exception:
                        pass
                    proc.stdin.close()
            except Exception:
                pass
            try:
                if proc.poll() is None:
                    proc.wait(timeout=0.8)
            except Exception:
                try:
                    proc.terminate()
                    proc.wait(timeout=0.8)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
            try:
                if proc.stdout and not proc.stdout.closed:
                    proc.stdout.close()
            except Exception:
                pass
        if self._job_handle and sys.platform == "win32":
            try:
                ctypes.windll.kernel32.CloseHandle(ctypes.c_void_p(self._job_handle))
            except Exception:
                pass
        self._job_handle = 0
        self._token = ""

    def close(self) -> None:
        with self._lock:
            self._closed = True
            self._cleanup_locked()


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

$calcResults = ''
$calcExpr = ''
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
            } elseif ($converted.automation_id -eq 'CalculatorResults') {
                $calcResults = [string]$converted.name
                $docPreview = $calcResults
                $docIsBlank = ([string]::IsNullOrWhiteSpace($docPreview))
                $foundDoc = $true
            } elseif ($converted.automation_id -eq 'CalculatorExpression') {
                $calcExpr = [string]$converted.name
            }
        } catch {}
    }
    if ($calcResults -and $calcExpr) {
        $docPreview = "$calcResults | $calcExpr"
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


def _get_process_exe_path(pid: int) -> str:
    """Resolve a process's real executable path via QueryFullProcessImageNameW (with psutil fallback)."""
    if sys.platform != "win32" or not pid:
        return ""
    try:
        kernel32 = ctypes.windll.kernel32
        kernel32.OpenProcess.restype = ctypes.c_void_p
        hproc = kernel32.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
        if hproc:
            try:
                buf = ctypes.create_unicode_buffer(1024)
                sz = wintypes.DWORD(1024)
                if kernel32.QueryFullProcessImageNameW(ctypes.c_void_p(hproc), 0, buf, ctypes.byref(sz)) and sz.value > 0:
                    return str(buf.value)
            finally:
                kernel32.CloseHandle(ctypes.c_void_p(hproc))
    except Exception:
        pass
    try:
        import psutil

        return str(psutil.Process(int(pid)).exe() or "")
    except Exception:
        return ""


class WindowsControlBackend:
    """Real Windows UI Automation + ctypes + pynput backend scoped to allowlisted apps."""

    verify_saved_file_on_disk: bool = True

    def __init__(self) -> None:
        self.last_locked_tab_rid: str = ""
        self._uia_worker = PersistentUIAWorker()

    def close(self) -> None:
        """Shut down the persistent private-pipe UIA helper cleanly."""
        self._uia_worker.close()

    def get_foreground_info(self) -> ForegroundInfo:
        if sys.platform != "win32":
            return ForegroundInfo(hwnd=0, pid=0, process_name="", window_class="", exe_path="")
        user32 = ctypes.windll.user32
        hwnd = int(user32.GetForegroundWindow() or 0)
        if not hwnd:
            return ForegroundInfo(hwnd=0, pid=0, process_name="", window_class="", exe_path="")
        pid_val = ctypes.c_ulong(0)
        user32.GetWindowThreadProcessId(ctypes.c_void_p(hwnd), ctypes.byref(pid_val))
        pid = int(pid_val.value or 0)
        cls_buf = ctypes.create_unicode_buffer(256)
        user32.GetClassNameW(ctypes.c_void_p(hwnd), cls_buf, 256)
        proc_name = ""
        exe_path = ""
        if pid:
            try:
                import psutil

                proc_name = str(psutil.Process(pid).name() or "")
            except Exception:
                proc_name = ""
            exe_path = _get_process_exe_path(pid)
        return ForegroundInfo(
            hwnd=hwnd,
            pid=pid,
            process_name=proc_name,
            window_class=cls_buf.value,
            exe_path=exe_path,
        )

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
        self,
        allowed_apps: Iterable[str] = DEFAULT_ALLOWED_APPS,
        extra_app_specs: dict[str, AllowedAppSpec] | None = None,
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
            exe_path = _get_process_exe_path(pid)
            title = self._window_title(int(hwnd))
            if is_blocked_app_or_window(process_name=proc, window_title=title, resolved_path=exe_path):
                return True
            for key in norm_allowed:
                spec = ALLOWED_APP_SPECS.get(key) or (extra_app_specs.get(key) if extra_app_specs else None)
                if not spec or proc not in spec.process_names:
                    continue
                if not is_trusted_app_exe_path(key, exe_path, extra_app_specs):
                    continue
                if spec.title_keywords and not any(kw in title.lower() for kw in spec.title_keywords):
                    continue
                found.append({"app_key": key, "hwnd": int(hwnd), "pid": pid, "display_name": spec.display_name})
                break
            return True

        user32.EnumWindows(_cb, 0)
        return found

    def _bring_trusted_window_to_foreground(
        self,
        hwnd: int,
        pid: int,
        *,
        app_key: str,
        extra_app_specs: dict[str, AllowedAppSpec] | None = None,
    ) -> bool:
        """Bring a verified allowlisted/session-approved window to foreground (never uses wildcard ASFW)."""
        if sys.platform != "win32":
            return False
        target_hwnd = int(hwnd or 0)
        target_pid = int(pid or 0)
        if not target_hwnd or not target_pid:
            return False
        key = normalize_app_key(app_key)
        spec = ALLOWED_APP_SPECS.get(key) or (extra_app_specs.get(key) if extra_app_specs else None)
        if spec is None:
            return False

        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        import psutil

        actual_pid_val = wintypes.DWORD()
        target_tid = int(user32.GetWindowThreadProcessId(ctypes.c_void_p(target_hwnd), ctypes.byref(actual_pid_val)) or 0)
        actual_pid = int(actual_pid_val.value or 0)
        if not actual_pid or actual_pid != target_pid:
            return False
        try:
            proc_name = str(psutil.Process(actual_pid).name() or "").lower()
        except Exception:
            return False
        exe_path = _get_process_exe_path(actual_pid)
        title = self._window_title(target_hwnd)
        if (
            proc_name not in spec.process_names
            or not is_trusted_app_exe_path(key, exe_path, extra_app_specs)
            or is_blocked_app_or_window(process_name=proc_name, window_title=title, resolved_path=exe_path)
            or (spec.title_keywords and not any(kw in title.lower() for kw in spec.title_keywords))
        ):
            return False

        try:
            user32.AllowSetForegroundWindow(wintypes.DWORD(actual_pid))
        except Exception:
            pass
        try:
            if user32.IsIconic(ctypes.c_void_p(target_hwnd)):
                user32.ShowWindow(ctypes.c_void_p(target_hwnd), 9)  # SW_RESTORE
            user32.BringWindowToTop(ctypes.c_void_p(target_hwnd))
            user32.SetForegroundWindow(ctypes.c_void_p(target_hwnd))
        except Exception:
            pass

        cur_fg = int(user32.GetForegroundWindow() or 0)
        if cur_fg == target_hwnd:
            return True

        # Only attach thread input if the CURRENT foreground window belongs to
        # Olirm itself or a verified trusted allowlisted/session-approved app.
        if cur_fg and target_tid:
            cur_pid_val = wintypes.DWORD()
            cur_tid = int(user32.GetWindowThreadProcessId(ctypes.c_void_p(cur_fg), ctypes.byref(cur_pid_val)) or 0)
            cur_pid = int(cur_pid_val.value or 0)
            trusted_holder = cur_pid == os.getpid()
            if not trusted_holder and cur_pid:
                try:
                    cur_proc = str(psutil.Process(cur_pid).name() or "").lower()
                except Exception:
                    cur_proc = ""
                cur_exe = _get_process_exe_path(cur_pid)
                cur_title = self._window_title(cur_fg)
                if cur_proc and not is_blocked_app_or_window(
                    process_name=cur_proc, window_title=cur_title, resolved_path=cur_exe
                ):
                    all_specs: dict[str, AllowedAppSpec] = dict(ALLOWED_APP_SPECS)
                    if extra_app_specs:
                        all_specs.update(extra_app_specs)
                    for ak, sp in all_specs.items():
                        if cur_proc in sp.process_names and is_trusted_app_exe_path(ak, cur_exe, extra_app_specs):
                            if not sp.title_keywords or any(kw in cur_title.lower() for kw in sp.title_keywords):
                                trusted_holder = True
                                break
            if trusted_holder and cur_tid:
                my_tid = int(kernel32.GetCurrentThreadId() or 0)
                attached_cur = False
                attached_tgt = False
                try:
                    if my_tid and cur_tid != my_tid:
                        attached_cur = bool(user32.AttachThreadInput(wintypes.DWORD(my_tid), wintypes.DWORD(cur_tid), True))
                    if my_tid and target_tid != my_tid and target_tid != cur_tid:
                        attached_tgt = bool(user32.AttachThreadInput(wintypes.DWORD(my_tid), wintypes.DWORD(target_tid), True))
                    user32.BringWindowToTop(ctypes.c_void_p(target_hwnd))
                    user32.SetForegroundWindow(ctypes.c_void_p(target_hwnd))
                except Exception:
                    pass
                finally:
                    if attached_tgt:
                        try:
                            user32.AttachThreadInput(wintypes.DWORD(my_tid), wintypes.DWORD(target_tid), False)
                        except Exception:
                            pass
                    if attached_cur:
                        try:
                            user32.AttachThreadInput(wintypes.DWORD(my_tid), wintypes.DWORD(cur_tid), False)
                        except Exception:
                            pass

        return int(user32.GetForegroundWindow() or 0) == target_hwnd

    def _run_uia_ps(
        self,
        *,
        mode: str = "observe",
        locked_pid: int | None = None,
        locked_hwnd: int | None = None,
        allowed_tabs: Iterable[str] = (),
        locked_tab_rid: str = "",
        active_app_key: str = "notepad",
        extra_app_specs: dict[str, AllowedAppSpec] | None = None,
        timeout: float = 12.0,
    ) -> dict[str, Any]:
        if sys.platform != "win32":
            return {"ok": False, "error": "windows_only"}
        app_key = normalize_app_key(active_app_key or "notepad")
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
        return self._uia_worker.request(
            {
                "op": "verify_type" if mode == "verify_type" else "observe",
                "locked_pid": int(locked_pid) if locked_pid else 0,
                "locked_hwnd": int(locked_hwnd) if locked_hwnd else 0,
                "locked_tab_rid": str(locked_tab_rid or "").strip(),
                "allowed_procs": _proc_list_env(app_key, extra_app_specs),
                "skip_tab_check": app_key != "notepad",
                "allowed_tabs": "|".join(t for t in cleaned_tabs if t),
            },
            timeout=timeout,
        )

    def open_allowed_app(
        self,
        app_key: str,
        *,
        extra_app_specs: dict[str, AllowedAppSpec] | None = None,
    ) -> tuple[bool, int, int, str, str]:
        """Launch or focus an allowlisted Stage 1 app (or session-approved unlisted app)."""
        key = normalize_app_key(app_key)
        if key == "notepad":
            return self.open_fresh_blank_notepad_tab()
        spec = ALLOWED_APP_SPECS.get(key) or (extra_app_specs.get(key) if extra_app_specs else None)
        if spec is None:
            return (False, 0, 0, "", f"Unsupported app '{app_key}'.")
        if sys.platform != "win32":
            return (False, 0, 0, "", "Olirm Control requires Windows.")

        try:
            subprocess.Popen([spec.launch_exe], close_fds=True, cwd=tempfile.gettempdir())
        except OSError as exc:
            return (False, 0, 0, "", f"Could not launch {spec.display_name}: {type(exc).__name__}")

        start_ts = time.monotonic()
        deadline = start_ts + 8.0
        last_activate_ts = -1.0
        fg = ForegroundInfo(0, 0, "", "")
        stable_polls = 0
        last_fg_hwnd = 0
        last_fg_pid = 0
        while time.monotonic() < deadline:
            fg = self.get_foreground_info()
            proc_low = fg.process_name.lower()
            title = self._window_title(fg.hwnd)
            matched = (
                proc_low in spec.process_names
                and bool(fg.hwnd)
                and bool(fg.pid)
                and is_trusted_app_exe_path(key, fg.exe_path, extra_app_specs)
                and (not spec.title_keywords or any(kw in title.lower() for kw in spec.title_keywords))
            )
            if matched:
                if stable_polls == 0 or fg.hwnd != last_fg_hwnd or fg.pid != last_fg_pid:
                    try:
                        ctypes.windll.user32.SetForegroundWindow(ctypes.c_void_p(fg.hwnd))
                    except Exception:
                        pass
                    last_fg_hwnd = fg.hwnd
                    last_fg_pid = fg.pid
                    stable_polls = 1
                else:
                    stable_polls += 1
                if stable_polls >= 3:
                    self.last_locked_tab_rid = ""
                    return (True, fg.hwnd, fg.pid, spec.display_name, "")
                time.sleep(0.2)
            else:
                stable_polls = 0
                last_fg_hwnd = 0
                last_fg_pid = 0
                now_ts = time.monotonic()
                if (now_ts - start_ts) >= 0.5 and (last_activate_ts < 0.0 or (now_ts - last_activate_ts) >= 0.6):
                    last_activate_ts = now_ts
                    for w in self.list_allowlisted_windows((key,), extra_app_specs=extra_app_specs):
                        if self._bring_trusted_window_to_foreground(
                            w["hwnd"], w["pid"], app_key=key, extra_app_specs=extra_app_specs
                        ):
                            break
                time.sleep(0.15)
        return (False, 0, 0, "", f"{spec.display_name} did not come to the foreground.")

    @staticmethod
    def _win_title_is_unmodified_untitled(title: str) -> bool:
        """True strictly when Win32 title is non-empty, unmodified (no leading '*'), and Untitled."""
        t = (title or "").strip()
        if not t or t.startswith("*"):
            return False
        return is_allowed_tab_label(t, "Untitled", ())

    def open_fresh_blank_notepad_tab(self) -> tuple[bool, int, int, str, str]:
        """Launch Notepad (or open a brand-new blank tab) without reading or modifying existing tabs."""
        if sys.platform != "win32":
            return (False, 0, 0, "", "Olirm Control Notepad backend requires Windows.")

        try:
            subprocess.Popen(["notepad.exe"], close_fds=True, cwd=tempfile.gettempdir())
        except OSError as exc:
            return (False, 0, 0, "", f"Could not launch Notepad: {type(exc).__name__}")

        start_ts = time.monotonic()
        deadline = start_ts + 6.0
        last_activate_ts = -1.0
        fg = ForegroundInfo(0, 0, "", "")
        while time.monotonic() < deadline:
            fg = self.get_foreground_info()
            if (
                fg.process_name.lower() in {"notepad", "notepad.exe"}
                and fg.hwnd
                and fg.pid
                and is_trusted_app_exe_path("notepad", fg.exe_path)
            ):
                break
            now_ts = time.monotonic()
            if (now_ts - start_ts) >= 0.45 and (last_activate_ts < 0.0 or (now_ts - last_activate_ts) >= 0.6):
                last_activate_ts = now_ts
                for w in self.list_allowlisted_windows(("notepad",)):
                    if self._bring_trusted_window_to_foreground(w["hwnd"], w["pid"], app_key="notepad"):
                        break
            time.sleep(0.15)
        if (
            fg.process_name.lower() not in {"notepad", "notepad.exe"}
            or not fg.hwnd
            or not is_trusted_app_exe_path("notepad", fg.exe_path)
        ):
            return (False, 0, 0, "", "Notepad did not come to the foreground.")

        try:
            ctypes.windll.user32.SetForegroundWindow(ctypes.c_void_p(fg.hwnd))
        except Exception:
            pass

        # Wait briefly (up to 0.8s) for Win11 WinUI frame to populate its Win32 title without reading tab contents.
        title_deadline = time.monotonic() + 0.8
        win_title = self._window_title(fg.hwnd)
        while not win_title.strip() and time.monotonic() < title_deadline:
            time.sleep(0.1)
            win_title = self._window_title(fg.hwnd)

        obs: ScreenObservation | None = None
        verified_blank = False
        locked_pid = fg.pid
        locked_hwnd = fg.hwnd

        # NEVER call observe_uia on an existing non-Untitled or modified (*...) tab!
        if self._win_title_is_unmodified_untitled(win_title):
            init_deadline = time.monotonic() + 2.0
            while time.monotonic() < init_deadline:
                fg_cur = self.get_foreground_info()
                if (
                    fg_cur.process_name.lower() not in {"notepad", "notepad.exe"}
                    or not fg_cur.hwnd
                    or not is_trusted_app_exe_path("notepad", fg_cur.exe_path)
                ):
                    return (False, 0, 0, "", "Notepad lost focus before verifying a blank tab.")
                cur_title = self._window_title(fg_cur.hwnd)
                if not self._win_title_is_unmodified_untitled(cur_title):
                    break
                obs_try = self.observe_uia(
                    locked_pid=fg_cur.pid,
                    locked_hwnd=fg_cur.hwnd,
                    locked_tab_name="",
                    allowed_saved_basenames=(),
                    active_app_key="notepad",
                )
                if obs_try.error in {"foreign_process", "pid_mismatch", "no_foreground_window"}:
                    return (False, 0, 0, "", "Notepad lost focus before verifying a blank tab.")
                tab_cand = (obs_try.active_tab_title or obs_try.window_title or "").strip()
                if is_allowed_tab_label(tab_cand, "Untitled", ()) and obs_try.document_is_blank:
                    obs = obs_try
                    fg = fg_cur
                    verified_blank = True
                    break
                time.sleep(0.2)

        if not verified_blank:
            fg_check = self.get_foreground_info()
            if (
                fg_check.process_name.lower() not in {"notepad", "notepad.exe"}
                or fg_check.pid != locked_pid
                or not is_trusted_app_exe_path("notepad", fg_check.exe_path)
            ):
                return (False, 0, 0, "", "Notepad lost focus before opening a new blank tab.")
            ok_sc, sc_err = self.execute_shortcut("ctrl+n")
            if not ok_sc:
                return (False, 0, 0, "", f"Failed to open a new blank Notepad tab: {sc_err}")

            # Poll up to 6.0s; check Win32 title FIRST so we never call observe_uia on an existing tab.
            t_start = time.monotonic()
            tab_deadline = t_start + 6.0
            retried_1 = False
            retried_2 = False
            while time.monotonic() < tab_deadline:
                time.sleep(0.2)
                fg = self.get_foreground_info()
                if (
                    fg.process_name.lower() not in {"notepad", "notepad.exe"}
                    or not fg.hwnd
                    or fg.pid != locked_pid
                    or not is_trusted_app_exe_path("notepad", fg.exe_path)
                ):
                    return (False, 0, 0, "", "Notepad lost focus after opening a new blank tab.")
                cur_title = self._window_title(fg.hwnd)
                if not self._win_title_is_unmodified_untitled(cur_title):
                    elapsed = time.monotonic() - t_start
                    if (not retried_1 and elapsed >= 1.8) or (not retried_2 and elapsed >= 3.6):
                        if not retried_1:
                            retried_1 = True
                        else:
                            retried_2 = True
                        ok_inv, _inv_err = self.execute_invoke_control(
                            name="Add New Tab",
                            automation_id="AddButton",
                            locked_pid=fg.pid,
                            active_app_key="notepad",
                        )
                        if not ok_inv:
                            self.execute_shortcut("ctrl+n")
                    continue
                obs_try = self.observe_uia(
                    locked_pid=fg.pid,
                    locked_hwnd=fg.hwnd,
                    locked_tab_name="",
                    allowed_saved_basenames=(),
                    active_app_key="notepad",
                )
                if obs_try.error in {"foreign_process", "pid_mismatch", "no_foreground_window"}:
                    return (False, 0, 0, "", "Notepad lost focus after opening a new blank tab.")
                tab_cand = (obs_try.active_tab_title or obs_try.window_title or "").strip()
                if is_allowed_tab_label(tab_cand, "Untitled", ()) and obs_try.document_is_blank:
                    obs = obs_try
                    verified_blank = True
                    break

            if not verified_blank or obs is None:
                return (
                    False, 0, 0, "",
                    "Could not verify a brand-new blank Notepad tab. Refusing to read or modify existing tabs.",
                )

        assert obs is not None
        locked_tab = re.sub(
            r"\.\s*(?:Unmodified|Modified)\.?$",
            "",
            (obs.active_tab_title or "Untitled").lstrip("*").strip(),
            flags=re.IGNORECASE,
        ).strip() or "Untitled"
        self.last_locked_tab_rid = obs.active_tab_rid or ""
        return (True, obs.hwnd or locked_hwnd, obs.pid or locked_pid, locked_tab, "")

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
        extra_app_specs: dict[str, AllowedAppSpec] | None = None,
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
            extra_app_specs=extra_app_specs,
            timeout=12.0,
        )
        obs = ScreenObservation(observed_at=time.time(), observation_mode="uia", app_key=app_key)
        obs.hwnd = int(data.get("hwnd") or 0)
        obs.pid = int(data.get("pid") or 0)
        obs.process_name = str(data.get("process_name") or "")
        obs.process_exe_path = str(data.get("exe_path") or "") or (_get_process_exe_path(obs.pid) if obs.pid else "")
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
            extra_app_specs=extra_app_specs,
            require_exe_path=(sys.platform == "win32"),
        )
        return obs

    def verify_before_type(
        self,
        *,
        locked_pid: int,
        locked_hwnd: int,
        active_app_key: str = "notepad",
        extra_app_specs: dict[str, AllowedAppSpec] | None = None,
    ) -> tuple[bool, str, UIAElementInfo | None]:
        data = self._run_uia_ps(
            mode="verify_type",
            locked_pid=locked_pid,
            locked_hwnd=locked_hwnd,
            active_app_key=active_app_key,
            extra_app_specs=extra_app_specs,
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

    def focus_save_filename_edit(
        self,
        *,
        locked_pid: int,
        locked_hwnd: int,
    ) -> tuple[bool, str, str]:
        """Focus Save As (#32770) File name Edit (aid=1001) after PID and non-password verification."""
        if sys.platform != "win32":
            return (False, "", "windows_only")
        data = self._uia_worker.request(
            {
                "op": "focus_save_filename_edit",
                "locked_pid": int(locked_pid),
                "locked_hwnd": int(locked_hwnd),
                "allowed_procs": _proc_list_env("notepad"),
            },
            timeout=10.0,
        )
        if not isinstance(data, dict) or not data.get("ok"):
            return (False, "", str((data or {}).get("error") or "focus_filename_failed"))
        return (True, str(data.get("text") or ""), "ok")

    def read_focused_text(
        self,
        *,
        locked_pid: int,
        locked_hwnd: int,
        active_app_key: str = "notepad",
        extra_app_specs: dict[str, AllowedAppSpec] | None = None,
    ) -> tuple[bool, str, str]:
        """Read text strictly from the focused non-password element via persistent private-pipe helper."""
        if sys.platform != "win32":
            return (False, "", "windows_only")
        data = self._uia_worker.request(
            {
                "op": "read_focused_text",
                "locked_pid": int(locked_pid),
                "allowed_procs": _proc_list_env(active_app_key, extra_app_specs),
            },
            timeout=10.0,
        )
        if not isinstance(data, dict) or not data.get("ok"):
            return (False, "", str((data or {}).get("error") or "uia_unreadable"))
        return (True, str(data.get("text") or ""), "ok")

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
        if (
            fg.process_name.lower() not in _allowed_procs_for_app(active_app_key)
            or fg.pid != locked_pid
            or not is_trusted_app_exe_path(active_app_key, fg.exe_path)
        ):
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
        extra_app_specs: dict[str, AllowedAppSpec] | None = None,
    ) -> tuple[bool, str]:
        """Invoke a UIA control directly via persistent private-pipe helper (DPI-independent, fail-closed)."""
        if sys.platform != "win32":
            return (False, "windows_only")
        if not name and not automation_id:
            return (False, "missing_target_name")
        data = self._uia_worker.request(
            {
                "op": "invoke_control",
                "locked_pid": int(locked_pid),
                "allowed_procs": _proc_list_env(active_app_key, extra_app_specs),
                "name": str(name or ""),
                "control_type": str(control_type or ""),
                "automation_id": str(automation_id or ""),
            },
            timeout=10.0,
        )
        if isinstance(data, dict) and data.get("ok"):
            return (True, "ok")
        return (False, str((data or {}).get("error") or "invoke_failed"))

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
            if (
                fg.process_name.lower() not in allowed_procs
                or fg.pid != locked_pid
                or not is_trusted_app_exe_path(active_app_key, fg.exe_path)
            ):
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
        extra_app_specs: dict[str, AllowedAppSpec] | None = None,
    ) -> tuple[bool, int, str]:
        """Type via persistent helper ValuePattern.SetValue first (exact, layout-independent), with SendInput fallback."""
        if stop_event.is_set():
            return (False, 0, "stopped")
        if sys.platform != "win32":
            return (False, 0, "windows_only")

        fg = self.get_foreground_info()
        if (
            fg.process_name.lower() not in _allowed_procs_for_app(active_app_key, extra_app_specs)
            or fg.pid != locked_pid
            or not is_trusted_app_exe_path(active_app_key, fg.exe_path, extra_app_specs)
        ):
            return (False, 0, "focus_lost")

        norm = normalize_line_endings(text)
        # For Save As replace mode (append=False on #32770), NEVER rely on SetValue/WM_SETTEXT alone:
        # Windows IFileSaveDialog updates its real commit path reliably only via real keyboard input.
        if not append and fg.window_class == "#32770":
            self.execute_shortcut("ctrl+a")
            stop_event.wait(0.05)
            self.execute_shortcut("backspace")
            stop_event.wait(0.05)
            return self._send_unicode_fallback(
                norm,
                locked_pid=locked_pid,
                stop_event=stop_event,
                chunk_delay=max(0.008, float(chunk_delay)),
                active_app_key=active_app_key,
            )

        data = self._uia_worker.request(
            {
                "op": "set_value",
                "locked_pid": int(locked_pid),
                "allowed_procs": _proc_list_env(active_app_key, extra_app_specs),
                "append_mode": bool(append),
                "text_b64": base64.b64encode(norm.encode("utf-8")).decode("ascii"),
            },
            timeout=10.0,
        )
        if isinstance(data, dict) and data.get("ok"):
            return (True, len(norm), "ok")
        err_code = str((data or {}).get("error") or "set_value_failed")
        if err_code in {"foreign_process", "pid_mismatch", "password_field", "focused_element_unknown"}:
            return (False, 0, "focus_lost" if err_code in {"foreign_process", "pid_mismatch"} else err_code)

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
