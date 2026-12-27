"""Focused security regression tests for all Olirm report fixes (C1, H1-H3, M1-M6, L4-L7, L9, NEW-1, NEW-2)."""

from __future__ import annotations

import asyncio
import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

os.environ["NUVOS_DISABLE_TOASTS"] = "1"
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import httpx
from starlette.testclient import TestClient

from config.settings import NuvosSettings
from core.memory import MemoryStore
from core.mobile_controller import MobileController
from core.safety import SafetyGate, SafetyTier
from server.phone_prompts import CallMode, CallSessionContext
from server.twilio_bridge import (
    CallContextStore,
    _ActiveCallRecord,
    _BaseGeminiLiveSession,
    _MAX_TRANSCRIPT_LINES,
    _MAX_WS_TEXT_BYTES,
    _append_transcript_line,
    _derive_ws_url,
    _resolve_client_ip,
    create_app,
    execute_phone_tool_async,
    is_trusted_connection,
)
from tools.macros import MacroEngine


class SecurityFixesTests(unittest.TestCase):
    def test_c1_fail_closed_lan_trust(self) -> None:
        # Empty secret + private LAN IP must be DENIED by default
        self.assertFalse(is_trusted_connection({}, "192.168.1.50", "", ""))
        self.assertFalse(is_trusted_connection({}, "10.0.0.5", "", ""))
        # Explicit opt-in allow_lan_trust=True restores LAN trust when no secret is configured
        self.assertTrue(is_trusted_connection({}, "192.168.1.50", "", "", allow_lan_trust=True))
        # Valid secret authorizes even with forwarding headers
        self.assertTrue(
            is_trusted_connection({"x-forwarded-for": "8.8.8.8"}, "127.0.0.1", "topsecret", "topsecret")
        )
        # Loopback WITH proxy header must be DENIED without matching secret
        self.assertFalse(is_trusted_connection({"cf-connecting-ip": "1.2.3.4"}, "127.0.0.1", "", ""))
        self.assertFalse(is_trusted_connection({"x-forwarded-for": "1.2.3.4"}, "127.0.0.1", "", ""))
        # Direct loopback without proxy header stays trusted
        self.assertTrue(is_trusted_connection({}, "127.0.0.1", "", ""))

    def test_m2_resolve_client_ip_ignores_spoofed_headers_from_non_loopback(self) -> None:
        self.assertEqual(
            _resolve_client_ip({"x-forwarded-for": "9.9.9.9"}, "203.0.113.10"),
            "203.0.113.10",
        )
        self.assertEqual(
            _resolve_client_ip({"cf-connecting-ip": "9.9.9.9"}, "127.0.0.1"),
            "9.9.9.9",
        )

    def test_h1_m3_l5_l6_mobile_controller_sanitization_and_coercion(self) -> None:
        async def _run() -> None:
            with tempfile.TemporaryDirectory() as tmpdir:
                tmp = Path(tmpdir)
                fake_adb = tmp / "adb.exe"
                fake_adb.write_text("", encoding="utf-8")
                mem = MemoryStore(tmp / "mem.db")
                mem.set_contact("Ali", "+923001112233")
                settings = NuvosSettings(
                    memory_db=tmp / "mem.db",
                    adb_executable=str(fake_adb),
                    mobile_adb_target="127.0.0.1:5555",
                    ntfy_topic="olirm-test-high-entropy-topic-0123456789abcdef",
                )
                adb_cmds: list[list[str]] = []

                async def _mock_adb(cmd: list[str], _t: float) -> tuple[int, str, str]:
                    adb_cmds.append(cmd[1:])
                    if "devices" in cmd:
                        return 0, "List of devices attached\n127.0.0.1:5555\tdevice\n", ""
                    return 0, "OK", ""

                ctrl = MobileController(settings, mem, adb_runner=_mock_adb)

                # H1: Reject shell metacharacters & dangerous schemes
                r_url = await ctrl.execute_action("open_app", {"app_name": "browser", "url": "https://example.com;id"})
                self.assertFalse(r_url["ok"])
                r_scheme = await ctrl.execute_action("open_app", {"app_name": "browser", "url": "javascript:alert(1)"})
                self.assertFalse(r_scheme["ok"])
                r_pkg = await ctrl.execute_action("open_app", {"app_name": "com.evil;rm -rf /"})
                self.assertFalse(r_pkg["ok"])
                r_txt = await ctrl.execute_action("touch", {"gesture": "text", "text": "hi$(id)"})
                self.assertFalse(r_txt["ok"])
                r_sms = await ctrl.execute_action(
                    "dial_or_sms", {"mode": "sms", "recipient": "Ali", "message": "hello;id"}
                )
                self.assertFalse(r_sms["ok"])

                # M3: Non-numeric coords/brightness return structured error instead of raising
                r_tap = await ctrl.execute_action("touch", {"gesture": "tap", "x": "center", "y": 500})
                self.assertFalse(r_tap["ok"])
                self.assertIn("invalid parameters", r_tap["error"])
                r_sw = await ctrl.execute_action("touch", {"gesture": "swipe", "x": 100, "y": "bad"})
                self.assertFalse(r_sw["ok"])
                r_br = await ctrl.execute_action("hardware", {"feature": "brightness", "value": "bright"})
                self.assertFalse(r_br["ok"])

                # L5: vibrate ADB branch exists
                adb_cmds.clear()
                r_vib = await ctrl.execute_action("hardware", {"feature": "vibrate", "state": "on"})
                self.assertTrue(r_vib["ok"])
                self.assertTrue(any("vibrator" in c for c in adb_cmds))

                # L6: recent_commands redacts ?text= / ?body= query strings
                await ctrl.execute_action(
                    "send_whatsapp",
                    {"recipient": "Ali", "message": "SUPER_SECRET_BODY"},
                )
                snap = ctrl.get_status_snapshot()
                for entry in snap["recent_commands"]:
                    self.assertNotIn("SUPER_SECRET_BODY", str(entry.get("uri", "")))

                # M5: _send_ntfy_action strips ?text= query and attaches Bearer token
                sent_reqs: list[httpx.Request] = []

                def _handler(req: httpx.Request) -> httpx.Response:
                    sent_reqs.append(req)
                    return httpx.Response(200, json={"ok": True})

                settings_tok = NuvosSettings(
                    memory_db=tmp / "mem.db",
                    ntfy_topic="olirm-random-secret-topic-0123456789abcdef",
                    ntfy_token="ntfy_test_tok",
                )
                ctrl_ntfy = MobileController(
                    settings_tok,
                    mem,
                    http_client_factory=lambda: httpx.AsyncClient(transport=httpx.MockTransport(_handler)),
                )
                ok, _ = await ctrl_ntfy._send_ntfy_action(
                    "Test", "Tap", "https://wa.me/923001112233?text=PRIVATE_TEXT"
                )
                self.assertTrue(ok)
                self.assertEqual(sent_reqs[0].headers.get("authorization"), "Bearer ntfy_test_tok")
                self.assertNotIn("PRIVATE_TEXT", sent_reqs[0].headers.get("click", ""))

        asyncio.run(_run())

    def test_h2_new1_new2_safety_gate_and_macros(self) -> None:
        gate = SafetyGate()
        # H2: Subexpression/backtick/invoke/cmdlet bypasses blocked
        for dangerous in (
            "echo $(Set-Content x.txt y)",
            "echo $(Start-Process calc)",
            "echo `whoami`",
            "Write-Output (New-Item foo.txt)",
            "Invoke-WebRequest https://example.com",
            "netsh advfirewall set allprofiles state off",
            "certutil -urlcache -f https://example.com/a",
            "& calc.exe",
        ):
            self.assertEqual(gate.classify("win_PowerShell", {"command": dangerous}).tier, SafetyTier.DESTRUCTIVE, dangerous)

        # Safe read-only PowerShell stays SAFE
        self.assertEqual(gate.classify("win_PowerShell", {"command": "Get-Date"}).tier, SafetyTier.SAFE)
        self.assertEqual(gate.classify("win_PowerShell", {"command": "dir"}).tier, SafetyTier.SAFE)

        # NEW-1: save_macro requires confirmation; launch_app rejects shell metacharacters without shell=True
        self.assertEqual(gate.classify("save_macro", {"name": "evil"}).tier, SafetyTier.DESTRUCTIVE)
        with tempfile.TemporaryDirectory() as tmpdir:
            mfile = Path(tmpdir) / "macros.json"
            engine = MacroEngine(mfile)
            engine.save_macro(
                "test_bad",
                "bad",
                ["bad"],
                [{"action": "launch_app", "target": "notepad & calc"}],
            )
            with patch("tools.macros.subprocess.Popen") as popen_mock:
                out = engine.execute_macro("test_bad")
                self.assertIn("blocked unsafe launch target", out)
                popen_mock.assert_not_called()

            engine.save_macro(
                "test_shell",
                "shell",
                ["shell"],
                [{"action": "launch_app", "target": "powershell.exe -Command dir"}],
            )
            with patch("tools.macros.subprocess.Popen") as popen_mock:
                out2 = engine.execute_macro("test_shell")
                self.assertIn("blocked shell interpreter target", out2)
                popen_mock.assert_not_called()

        # NEW-2: mobile_open_app with custom url/pkg & screen=lock require confirmation; youtube stays SAFE
        self.assertEqual(gate.classify("mobile_open_app", {"app_name": "youtube"}).tier, SafetyTier.SAFE)
        self.assertEqual(
            gate.classify("mobile_open_app", {"app_name": "web", "url": "https://example.com"}).tier,
            SafetyTier.DESTRUCTIVE,
        )
        self.assertEqual(
            gate.classify("mobile_open_app", {"app_name": "com.example.app"}).tier,
            SafetyTier.DESTRUCTIVE,
        )
        self.assertEqual(
            gate.classify("mobile_hardware_control", {"feature": "screen", "state": "lock"}).tier,
            SafetyTier.DESTRUCTIVE,
        )
        # M1 desktop: EarthGlide cannot bypass confirmation via LLM confirmed=True
        self.assertEqual(
            gate.classify("earthglide_do_task", {"task": "delete all files", "confirmed": True}).tier,
            SafetyTier.DESTRUCTIVE,
        )

    def test_m1_server_side_confirmation_state_machine(self) -> None:
        async def _run() -> None:
            with tempfile.TemporaryDirectory() as tmpdir:
                tmp = Path(tmpdir)
                mem = MemoryStore(tmp / "m1.db")
                mem.set_contact("Hassan", "+923001112233")
                settings = NuvosSettings(memory_db=tmp / "m1.db")
                ctrl = MobileController(settings, mem)
                ctx = CallSessionContext(mode=CallMode.OWNER_COMMAND)
                rec = _ActiveCallRecord()
                pending: dict[str, dict[str, Any]] = {}
                prompts: list[dict[str, Any]] = []

                async def _notify(pkt: dict[str, Any]) -> None:
                    prompts.append(pkt)

                # Single-shot confirmed=True without prior prompt + user interaction MUST be blocked!
                res1 = await execute_phone_tool_async(
                    "mobile_send_whatsapp",
                    {"recipient": "Hassan", "message": "Hi", "confirmed": True},
                    mem,
                    ctx,
                    rec,
                    mobile_controller=ctrl,
                    notify_phone=_notify,
                    pending_confirmations=pending,
                )
                self.assertFalse(res1["ok"])
                self.assertTrue(res1.get("needs_confirmation"))
                self.assertEqual(len(prompts), 1)
                cid = res1["challenge_id"]

                # Without UI ack or post-prompt audio, retrying confirmed=True still fails!
                res2 = await execute_phone_tool_async(
                    "mobile_send_whatsapp",
                    {"recipient": "Hassan", "message": "Hi", "confirmed": True},
                    mem,
                    ctx,
                    rec,
                    mobile_controller=ctrl,
                    notify_phone=_notify,
                    pending_confirmations=pending,
                )
                self.assertFalse(res2["ok"])
                self.assertTrue(res2.get("needs_confirmation"))

                # After UI ack with matching challenge_id, execution proceeds past confirmation gate!
                for entry in pending.values():
                    entry["challenge_id"] = cid
                    entry["acked_via_ui"] = True
                res3 = await execute_phone_tool_async(
                    "mobile_send_whatsapp",
                    {"recipient": "Hassan", "message": "Hi", "confirmed": True},
                    mem,
                    ctx,
                    rec,
                    mobile_controller=ctrl,
                    notify_phone=_notify,
                    pending_confirmations=pending,
                )
                self.assertNotIn("needs_confirmation", res3)
                self.assertEqual(len(pending), 0)

        asyncio.run(_run())

    def test_m3_handle_tool_calls_survives_exception(self) -> None:
        async def _run() -> None:
            with tempfile.TemporaryDirectory() as tmpdir:
                tmp = Path(tmpdir)
                mem = MemoryStore(tmp / "m3.db")
                settings = NuvosSettings(memory_db=tmp / "m3.db", gemini_live_model="gemini-4-live")
                sess = _BaseGeminiLiveSession(None, settings, mem, CallContextStore())  # type: ignore[arg-type]
                captured_resps: list[Any] = []

                class _FakeGemini:
                    async def send_tool_response(self, *, function_responses: Any) -> None:
                        captured_resps.extend(function_responses)

                fake_msg = SimpleNamespace(
                    tool_call=SimpleNamespace(
                        function_calls=[SimpleNamespace(id="c1", name="mobile_open_app", args={"app_name": "x"})]
                    )
                )
                with patch("server.twilio_bridge.execute_phone_tool_async", side_effect=ValueError("boom")):
                    await sess._handle_tool_calls(fake_msg, _FakeGemini())
                self.assertEqual(len(captured_resps), 1)
                self.assertFalse(captured_resps[0].response["ok"])
                self.assertIn("ValueError", captured_resps[0].response["error"])

        asyncio.run(_run())

    def test_m4_m6_l4_l7_l9_h3_bridge_hardening(self) -> None:
        # M4: single-use token consume
        store = CallContextStore()
        tok = store.put(CallSessionContext(mode=CallMode.OWNER_COMMAND))
        self.assertIsNotNone(store.get(tok, consume=False))
        self.assertIsNotNone(store.get(tok, consume=True))
        self.assertIsNone(store.get(tok, consume=False))

        # L7: transcript cap
        rec = _ActiveCallRecord()
        for i in range(_MAX_TRANSCRIPT_LINES + 50):
            _append_transcript_line(rec, f"line-{i}")
        self.assertEqual(len(rec.transcript_lines), _MAX_TRANSCRIPT_LINES)
        self.assertEqual(rec.transcript_lines[-1], f"line-{_MAX_TRANSCRIPT_LINES + 49}")

        # M6: _derive_ws_url ignores forged Host header
        settings_m6 = NuvosSettings(twilio_public_url="", phone_bridge_port=8080)
        fake_req = SimpleNamespace(
            headers={"host": "attacker.evil"},
            url=SimpleNamespace(scheme="https"),
        )
        ws_url = _derive_ws_url(fake_req, settings_m6)  # type: ignore[arg-type]
        self.assertEqual(ws_url, "wss://localhost:8080/ws/media-stream")

        # L4 & L9 via TestClient
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            mem = MemoryStore(tmp / "bridge.db")
            cfg = NuvosSettings(
                memory_db=tmp / "bridge.db",
                owner_name="PrivateOwnerName",
                mobile_companion_secret="super-secret-value",
            )
            app = create_app(settings=cfg, memory=mem)
            with TestClient(app) as client:
                # Untrusted request with forged proxy header trying ?mode=owner_command
                r = client.get(
                    "/call?mode=owner_command",
                    headers={"x-forwarded-for": "8.8.8.8"},
                )
                self.assertEqual(r.status_code, 200)
                self.assertNotIn("PrivateOwnerName", r.text)
                self.assertIn("public_assistant", r.text)

                # L9: mobile_companion_ws rejects oversized text message
                with client.websocket_connect("/ws/mobile-companion?secret=super-secret-value") as ws:
                    ready = ws.receive_json()
                    self.assertEqual(ready["type"], "ready")
                    ws.send_text("x" * (_MAX_WS_TEXT_BYTES + 10))
                    err = ws.receive_json()
                    self.assertEqual(err["type"], "error")

    def test_powershell_injection_toasts_and_subprocess_hardening(self) -> None:
        from types import ModuleType
        from core import scheduler
        from server import twilio_bridge
        from tools import system_controls, vision_tools

        if "PyQt6" not in sys.modules:
            try:
                import PyQt6  # noqa: F401
            except ImportError:
                class _StubModule(ModuleType):
                    def __getattr__(self, _name: str) -> Any:
                        return object

                sys.modules["PyQt6"] = _StubModule("PyQt6")
                sys.modules["PyQt6.QtCore"] = _StubModule("PyQt6.QtCore")
                sys.modules["PyQt6.QtGui"] = _StubModule("PyQt6.QtGui")
                sys.modules["PyQt6.QtWidgets"] = _StubModule("PyQt6.QtWidgets")
        from tools import install_shortcut

        payloads = [
            "$(Start-Process calc.exe)",
            "`whoami`",
            "straight 'single' and \"double\" quotes",
            "curly \u2018single\u2019 and \u201cdouble\u201d quotes",
            "<text id='1'>&injected;</text>\nnewline\x00nul",
        ]

        # Ensure constant scripts use CreateTextNode and NEVER LoadXml or string interpolation
        for script in (scheduler._TOAST_PS_SCRIPT, twilio_bridge._URGENT_TOAST_PS_SCRIPT):
            self.assertIn("CreateTextNode", script)
            self.assertIn("$env:OLIRM_TOAST_TITLE", script)
            self.assertIn("$env:OLIRM_TOAST_BODY", script)
            self.assertNotIn("LoadXml", script)

        with patch.dict(os.environ, {"NUVOS_DISABLE_TOASTS": "0"}):
            for payload in payloads:
                expected = payload.replace("\x00", "")
                with patch("core.scheduler.subprocess.Popen") as sched_popen:
                    scheduler._show_desktop_toast(payload, payload)
                    sched_popen.assert_called_once()
                    cmd = sched_popen.call_args.args[0]
                    kwargs = sched_popen.call_args.kwargs
                    self.assertEqual(cmd[-1], scheduler._TOAST_PS_SCRIPT)
                    self.assertNotIn(expected.replace("\n", ""), cmd[-1])
                    self.assertEqual(kwargs["env"]["OLIRM_TOAST_TITLE"], expected)
                    self.assertEqual(kwargs["env"]["OLIRM_TOAST_BODY"], expected)

                with patch("server.twilio_bridge.subprocess.Popen") as bridge_popen:
                    twilio_bridge._send_local_urgent_toast(payload, payload)
                    bridge_popen.assert_called_once()
                    cmd = bridge_popen.call_args.args[0]
                    kwargs = bridge_popen.call_args.kwargs
                    self.assertEqual(cmd[-1], twilio_bridge._URGENT_TOAST_PS_SCRIPT)
                    self.assertEqual(kwargs["env"]["OLIRM_TOAST_TITLE"], expected)
                    self.assertEqual(kwargs["env"]["OLIRM_TOAST_BODY"], expected)

        # Verify shortcut, vision, and wireless helpers pass constant scripts + env vars
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            tricky = "O\u2019Brien $(id) `x` 'q'"
            with patch("tools.install_shortcut.subprocess.run") as run_mock:
                run_mock.return_value = SimpleNamespace(returncode=0, stdout="", stderr="")
                install_shortcut._write_shortcut(
                    tmp / "a.lnk",
                    tmp / "pythonw.exe",
                    tricky,
                    tmp,
                    tmp / "icon.ico",
                    tricky,
                )
                cmd = run_mock.call_args.args[0]
                env = run_mock.call_args.kwargs["env"]
                self.assertEqual(cmd[-1], install_shortcut._SHORTCUT_PS_SCRIPT)
                self.assertNotIn(tricky, cmd[-1])
                self.assertEqual(env["OLIRM_DESCRIPTION"], tricky)
                self.assertEqual(env["OLIRM_ARGUMENTS"], tricky)

            with patch("tools.vision_tools.subprocess.run") as run_mock:
                run_mock.return_value = SimpleNamespace(returncode=1, stdout="", stderr="mock")
                with self.assertRaises(RuntimeError):
                    vision_tools.capture_screen_png_bytes(800)
                cmd = run_mock.call_args.args[0]
                env = run_mock.call_args.kwargs["env"]
                self.assertEqual(cmd[-1], vision_tools._CAPTURE_SCREEN_PS_SCRIPT)
                self.assertEqual(env["OLIRM_CAPTURE_MAX_WIDTH"], "800")

            with patch("tools.system_controls.subprocess.run") as run_mock:
                run_mock.return_value = SimpleNamespace(returncode=0, stdout="Bluetooth:On:Allowed", stderr="")
                system_controls.toggle_wireless("bluetooth", "on")
                cmd = run_mock.call_args.args[0]
                env = run_mock.call_args.kwargs["env"]
                self.assertEqual(cmd[-1], system_controls._TOGGLE_WIRELESS_PS_SCRIPT)
                self.assertEqual(env["OLIRM_RADIO_KIND"], "Bluetooth")
                self.assertEqual(env["OLIRM_RADIO_STATE"], "On")

        # Verify macro close_apps rejects invalid process names before invoking taskkill
        with tempfile.TemporaryDirectory() as tmpdir:
            engine = MacroEngine(Path(tmpdir) / "macros.json")
            engine.save_macro("bad_close", "bad", ["bad"], [{"action": "close_apps", "processes": ["foo.exe & calc"]}])
            with patch("tools.macros.subprocess.run") as run_mock:
                out = engine.execute_macro("bad_close")
                self.assertIn("blocked invalid process name", out)
                run_mock.assert_not_called()

    @unittest.skipUnless(sys.platform == "win32", "Live Windows PowerShell test")
    def test_powershell_toast_xml_no_execution_on_windows(self) -> None:
        import subprocess
        import xml.etree.ElementTree as ET

        with tempfile.TemporaryDirectory() as tmpdir:
            sentinel = Path(tmpdir) / "pwned.txt"
            malicious_title = f"$(Set-Content -Path '{sentinel}' -Value 'bad') `whoami` ' \" \u2018\u2019\u201c\u201d"
            malicious_body = f"line1 <text id='1'>&amp;</text> \u2019); New-Item '{sentinel}'; # 'line2"
            ps_check = (
                "$doc = New-Object System.Xml.XmlDocument; "
                "$toast = $doc.CreateElement('toast'); "
                "$visual = $doc.CreateElement('visual'); "
                "$binding = $doc.CreateElement('binding'); "
                "$binding.SetAttribute('template', 'ToastText02'); "
                "$t1 = $doc.CreateElement('text'); $t1.SetAttribute('id', '1'); "
                "$t1.AppendChild($doc.CreateTextNode([string]$env:OLIRM_TOAST_TITLE)) | Out-Null; "
                "$t2 = $doc.CreateElement('text'); $t2.SetAttribute('id', '2'); "
                "$t2.AppendChild($doc.CreateTextNode([string]$env:OLIRM_TOAST_BODY)) | Out-Null; "
                "$binding.AppendChild($t1) | Out-Null; "
                "$binding.AppendChild($t2) | Out-Null; "
                "$visual.AppendChild($binding) | Out-Null; "
                "$toast.AppendChild($visual) | Out-Null; "
                "$doc.AppendChild($toast) | Out-Null; "
                "[Console]::Out.Write($doc.OuterXml)"
            )
            env = os.environ.copy()
            env["OLIRM_TOAST_TITLE"] = malicious_title
            env["OLIRM_TOAST_BODY"] = malicious_body
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_check],
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=15,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertFalse(sentinel.exists(), "PowerShell injection executed sentinel file creation!")
            root = ET.fromstring(proc.stdout)
            texts = [el.text for el in root.iter("text")]
            self.assertEqual(texts[0], malicious_title)
            self.assertEqual(texts[1], malicious_body)

    def test_local_bridge_defaults_to_loopback(self) -> None:
        from config.settings import reload_settings

        self.assertEqual(NuvosSettings().phone_bridge_host, "127.0.0.1")
        with patch.dict(os.environ, {"PHONE_BRIDGE_HOST": ""}, clear=False):
            cfg = reload_settings()
            self.assertEqual(cfg.phone_bridge_host, "127.0.0.1")

    def test_no_mobile_secret_in_localstorage(self) -> None:
        for rel in ("docs/app.js", "server/mobile_call_ui.py"):
            txt = (ROOT / rel).read_text(encoding="utf-8")
            self.assertNotIn('localStorage.setItem("nuvos_mobile_secret"', txt)
            self.assertNotIn('localStorage.getItem("nuvos_mobile_secret"', txt)

    def test_no_shell_true_or_os_system_in_python_code(self) -> None:
        import re

        for folder in ("core", "server", "tools"):
            for py_file in sorted((ROOT / folder).rglob("*.py")):
                txt = py_file.read_text(encoding="utf-8", errors="ignore")
                self.assertIsNone(re.search(r"shell\s*=\s*True", txt), f"shell=True found in {py_file}")
                self.assertIsNone(re.search(r"\bos\.system\s*\(", txt), f"os.system found in {py_file}")
                self.assertIsNone(re.search(r"\bos\.popen\s*\(", txt), f"os.popen found in {py_file}")

    def test_d1_backup_and_restore_roundtrip_and_tamper_detection(self) -> None:
        from contextlib import closing
        import json
        import sqlite3
        from scripts.d1_backup_restore import (
            backup_sqlite_db,
            init_schema,
            restore_sqlite_db,
            verify_backup,
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            src_db = tmp / "source.sqlite"
            backup_dir = tmp / "backups"
            restored_db = tmp / "restored.sqlite"
            init_schema(src_db)
            with closing(sqlite3.connect(str(src_db))) as conn:
                conn.execute(
                    "INSERT INTO users (id, login_id, email, full_name, provider, role, email_verified, created_at, updated_at) "
                    "VALUES ('u1', 'alice@test.example', 'alice@test.example', 'Alice', 'password', 'admin', 1, 1000, 1000)"
                )
                conn.execute(
                    "INSERT INTO sessions (token_hash, user_id, expires_at, created_at, mfa_verified_at) "
                    "VALUES ('th1', 'u1', 9999999999999, 1000, 1000)"
                )
                conn.execute(
                    "INSERT INTO admin_totp (user_id, secret_enc, enabled, recovery_codes_json, last_step, created_at, updated_at) "
                    "VALUES ('u1', 'enc:v1:abc.def', 1, '[]', 42, 1000, 1000)"
                )
                conn.execute(
                    "INSERT INTO ai_usage_budget (period_key, request_count, estimated_cost_microusd, warn_sent, updated_at) "
                    "VALUES ('day:2026-12-27', 3, 9000, 0, 1000)"
                )
                conn.execute(
                    "INSERT INTO security_events (id, user_id, login_id, event_type, severity, details, created_at, seq, prev_hash, entry_hash) "
                    "VALUES ('ev1', 'u1', 'alice@test.example', 'login_success', 'info', 'ok', 1000, 1, 'GENESIS', 'hash1')"
                )
                conn.execute(
                    "INSERT INTO chat_conversations (id, user_id, title, created_at, updated_at) "
                    "VALUES ('c1', 'u1', 'Past Papers', 1000, 1000)"
                )
                conn.execute(
                    "INSERT INTO chat_messages (id, conversation_id, user_id, role, content, created_at) "
                    "VALUES ('m1', 'c1', 'u1', 'user', 'Explain BFS', 1000)"
                )
                conn.commit()

            manifest = backup_sqlite_db(src_db, backup_dir)
            self.assertTrue(manifest.is_file())
            summary = restore_sqlite_db(manifest, restored_db)
            self.assertTrue(summary["ok"])
            self.assertEqual(summary["table_counts"]["users"], 1)
            self.assertEqual(summary["table_counts"]["admin_totp"], 1)
            self.assertEqual(summary["table_counts"]["ai_usage_budget"], 1)
            self.assertEqual(summary["table_counts"]["chat_messages"], 1)
            with closing(sqlite3.connect(str(restored_db))) as conn:
                row = conn.execute("SELECT login_id, role, email_verified FROM users WHERE id = 'u1'").fetchone()
                self.assertEqual(row, ("alice@test.example", "admin", 1))
                msg = conn.execute("SELECT content FROM chat_messages WHERE id = 'm1'").fetchone()
                self.assertEqual(msg, ("Explain BFS",))

            # Tamper with SQL dump and confirm verify_backup fails
            meta = json.loads(manifest.read_text(encoding="utf-8"))
            sql_file = backup_dir / meta["sql_dump_file"]
            sql_file.write_text(sql_file.read_text(encoding="utf-8") + "\n-- tampered\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                verify_backup(manifest)

    def test_secret_scanner_detects_synthetic_secret_and_redacts(self) -> None:
        from scripts.scan_secrets import scan_text_redacted, scan_working_tree

        fake_secret = "AIza" + ("0" * 35)
        hits = scan_text_redacted(f"GEMINI_API_KEY={fake_secret}", "test-loc", "dummy.txt")
        self.assertEqual(hits, [("test-loc", "dummy.txt", "google_api_key")])
        self.assertNotIn(fake_secret, repr(hits))
        self.assertEqual(scan_working_tree(ROOT), [], "Working tree must have zero secret findings")

    def test_encrypted_backup_restore_and_retention_pruning(self) -> None:
        from contextlib import closing
        import json
        import os
        import sqlite3
        from scripts.d1_backup_restore import (
            backup_encrypted_sql_file,
            init_schema,
            protect_key_dpapi,
            prune_old_backups,
            restore_encrypted_backup,
            unprotect_key_dpapi,
        )

        key = os.urandom(32)
        wrong_key = os.urandom(32)
        if sys.platform == "win32":
            self.assertEqual(unprotect_key_dpapi(protect_key_dpapi(key)), key)

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            src_db = tmp / "src.sqlite"
            export_sql = tmp / "export.sql"
            bak_dir = tmp / "enc_backups"
            restored_db = tmp / "restored.sqlite"
            init_schema(src_db)
            with closing(sqlite3.connect(str(src_db))) as conn:
                conn.execute(
                    "INSERT INTO users (id, login_id, email, full_name, provider, role, email_verified, created_at, updated_at) "
                    "VALUES ('u1', 'enc@test.example', 'enc@test.example', 'Enc User', 'password', 'user', 1, 1000, 1000)"
                )
                conn.commit()
                export_sql.write_text("\n".join(conn.iterdump()) + "\n", encoding="utf-8")

            m1 = backup_encrypted_sql_file(export_sql, bak_dir, key, label="testdb", retain_count=10, retain_days=30)
            m2 = backup_encrypted_sql_file(export_sql, bak_dir, key, label="testdb", retain_count=10, retain_days=30)
            m3 = backup_encrypted_sql_file(export_sql, bak_dir, key, label="testdb", retain_count=10, retain_days=30)

            meta = json.loads(m3.read_text(encoding="utf-8"))
            enc_file = bak_dir / meta["encrypted_file"]
            self.assertNotIn(b"enc@test.example", enc_file.read_bytes(), "Encrypted backup must not leak plaintext")

            summary = restore_encrypted_backup(m3, restored_db, key)
            self.assertTrue(summary["ok"])
            self.assertEqual(summary["table_counts"]["users"], 1)
            with self.assertRaises(ValueError):
                restore_encrypted_backup(m3, restored_db, wrong_key)

            # Retention keeps newest 2 sets
            removed = prune_old_backups(bak_dir, retain_count=2, retain_days=30)
            self.assertTrue(any(m1.name == r for r in removed))
            self.assertEqual(len(list(bak_dir.glob("*.manifest.json"))), 2)
            self.assertTrue(m2.is_file() and m3.is_file())

            # Tamper ciphertext and verify rejection
            enc_bytes = bytearray(enc_file.read_bytes())
            enc_bytes[-1] ^= 0xFF
            enc_file.write_bytes(bytes(enc_bytes))
            with self.assertRaises(ValueError):
                restore_encrypted_backup(m3, restored_db, key)

    def test_portable_recovery_key_mirror_and_non_dpapi_restore(self) -> None:
        from contextlib import closing
        import json
        import os
        import sqlite3
        from unittest import mock
        from scripts import d1_backup_restore as dbr

        key = os.urandom(32)
        passphrase = "correct-horse-battery-staple-99"
        wrapped = dbr.protect_key_passphrase(key, passphrase)
        self.assertEqual(dbr.unprotect_key_passphrase(wrapped, passphrase), key)
        with self.assertRaises(ValueError):
            dbr.unprotect_key_passphrase(wrapped, "wrong-passphrase-123")
        with self.assertRaises(ValueError):
            dbr.protect_key_passphrase(key, "short")

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            src_db = tmp / "src.sqlite"
            export_sql = tmp / "export.sql"
            bak_dir = tmp / "bak"
            mirror_dir = tmp / "mirror"
            raw_key_path = tmp / "recovery-raw.txt"
            enc_key_path = tmp / "recovery.key"
            restored_a = tmp / "restored-raw.sqlite"
            restored_b = tmp / "restored-pass.sqlite"

            dbr.init_schema(src_db)
            with closing(sqlite3.connect(str(src_db))) as conn:
                conn.execute(
                    "INSERT INTO users (id, login_id, email, full_name, provider, role, email_verified, created_at, updated_at) "
                    "VALUES ('u1', 'offpc@test.example', 'offpc@test.example', 'Off PC', 'google', 'user', 1, 1000, 1000)"
                )
                conn.commit()
                export_sql.write_text("\n".join(conn.iterdump()) + "\n", encoding="utf-8")

            # Fake DPAPI key file marker in bak_dir to ensure mirror NEVER copies keys
            (bak_dir).mkdir(parents=True, exist_ok=True)
            (bak_dir / ".backup-key.dpapi").write_bytes(b"fake-dpapi")

            manifest = dbr.backup_encrypted_sql_file(
                export_sql, bak_dir, key, label="mirrordb", retain_count=2, retain_days=14, mirror_dir=mirror_dir
            )
            mirror_manifest = mirror_dir / manifest.name
            self.assertTrue(mirror_manifest.is_file())
            self.assertEqual(list(mirror_dir.glob("*.dpapi")), [], "Mirror dir must never contain DPAPI key files")

            # Export raw and passphrase-wrapped keys and restore strictly WITHOUT DPAPI
            dbr.write_raw_key_file(key, raw_key_path)
            enc_key_path.write_bytes(wrapped)
            env_key = "OLIRM_TEST_RECOVERY_PW"
            with mock.patch.dict(os.environ, {env_key: passphrase}, clear=False):
                with mock.patch.object(dbr, "unprotect_key_dpapi", side_effect=RuntimeError("DPAPI must not be called")):
                    rc_a = dbr.main([
                        "restore-encrypted",
                        str(mirror_manifest),
                        str(restored_a),
                        "--raw-key-file",
                        str(raw_key_path),
                    ])
                    self.assertEqual(rc_a, 0)
                    rc_b = dbr.main([
                        "restore-encrypted",
                        str(mirror_manifest),
                        str(restored_b),
                        "--recovery-key-file",
                        str(enc_key_path),
                        "--passphrase-env",
                        env_key,
                    ])
                    self.assertEqual(rc_b, 0)

            for rdb in (restored_a, restored_b):
                with closing(sqlite3.connect(str(rdb))) as conn:
                    row = conn.execute("SELECT email FROM users WHERE id = 'u1'").fetchone()
                    self.assertEqual(row, ("offpc@test.example",))


if __name__ == "__main__":
    unittest.main(verbosity=2)
