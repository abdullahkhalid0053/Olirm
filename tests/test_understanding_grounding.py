"""Unit tests for code-attached verified source links (desktop Python + Cloudflare Worker JS)."""

from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core.safety import SafetyGate, SafetyTier, requires_explicit_messaging_app
from config.system_prompt import build_system_prompt
from tools.web_actions import attach_verified_source_links


class CodeAttachedSourceLinksTests(unittest.TestCase):
    def test_dev_fct_02_replaces_wrapped_model_url_with_exact_code_url(self) -> None:
        model_reply = (
            "The capital city of Canada is Ottawa.\n\n"
            "Source: https://en.wikipedia.org/wiki/Ottawa_capital_of\n_Canada"
        )
        sources = [
            {
                "title": "Ottawa capital of Canada",
                "url": "https://en.wikipedia.org/wiki/Ottawa_capital_of_Canada",
                "provider": "wikipedia",
            }
        ]
        out = attach_verified_source_links(model_reply, sources)
        self.assertIn("The capital city of Canada is Ottawa.", out)
        self.assertIn("https://en.wikipedia.org/wiki/Ottawa_capital_of_Canada", out)
        self.assertNotIn("Ottawa_capital_of\n_Canada", out)

    def test_strips_fabricated_url_when_no_verified_sources(self) -> None:
        model_reply = (
            "Mercury is closest to the Sun. You can check https://fake.example/invented-page for details."
        )
        out = attach_verified_source_links(model_reply, [])
        self.assertNotIn("http://", out)
        self.assertNotIn("https://", out)
        self.assertNotIn("fake.example", out)
        self.assertIn("Mercury is closest to the Sun.", out)

    def test_appends_all_unique_verified_urls_when_model_writes_none(self) -> None:
        model_reply = "Python was created by Guido van Rossum and first released in 1991."
        sources = [
            {"title": "Python", "url": "https://en.wikipedia.org/wiki/Python_(programming_language)"},
            {"title": "Guido", "url": "https://en.wikipedia.org/wiki/Guido_van_Rossum"},
            {"title": "Python duplicate", "url": "https://en.wikipedia.org/wiki/Python_(programming_language)"},
        ]
        out = attach_verified_source_links(model_reply, sources)
        self.assertEqual(out.count("https://en.wikipedia.org/wiki/Python_(programming_language)"), 1)
        self.assertEqual(out.count("https://en.wikipedia.org/wiki/Guido_van_Rossum"), 1)

    def test_worker_js_attach_verified_source_links_matches_python_contract(self) -> None:
        worker_path = ROOT / "cloudflare-worker" / "worker.js"
        js = r"""
const fs = require("fs");
const vm = require("vm");
const src = fs.readFileSync(process.argv[1], "utf8");
const stripped = src.replace(/export\s+default\s*(\{[\s\S]*\})\s*;?\s*$/, "globalThis.__workerDefault = $1;");
const ctx = vm.createContext({
  URL, URLSearchParams, Headers, Response, Request, TextEncoder, TextDecoder,
  Map, Set, Math, Date, Number, String, Boolean, Array, Object, JSON, Error, RegExp, Promise, console,
  crypto: globalThis.crypto, btoa: globalThis.btoa, atob: globalThis.atob,
  AbortSignal: globalThis.AbortSignal, fetch: async () => { throw new Error("no net"); },
});
vm.runInContext(stripped + "\nglobalThis.__fn = attachVerifiedSourceLinks;", ctx, { filename: "worker.js" });
const fn = ctx.__fn;
const r1 = fn("The capital city of Canada is Ottawa.\n\nSource: https://en.wikipedia.org/wiki/Ottawa_capital_of\n_Canada", [
  { title: "Ottawa", url: "https://en.wikipedia.org/wiki/Ottawa_capital_of_Canada" },
]);
const r2 = fn("Check https://evil-invented.example/fake for more.", []);
process.stdout.write(JSON.stringify({ r1, r2 }));
"""
        proc = subprocess.run(
            ["node", "-e", js, str(worker_path)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = json.loads(proc.stdout)
        self.assertIn("https://en.wikipedia.org/wiki/Ottawa_capital_of_Canada", data["r1"])
        self.assertNotIn("Ottawa_capital_of\n_Canada", data["r1"])
        self.assertNotIn("evil-invented.example", data["r2"])


class MessagingAppClarificationAndSafetyTests(unittest.TestCase):
    def test_requires_explicit_messaging_app_blocks_unmentioned_whatsapp(self) -> None:
        self.assertTrue(requires_explicit_messaging_app("whatsapp_open_chat", "Message Sana that I will be late."))
        self.assertTrue(requires_explicit_messaging_app("whatsapp_send_message", "Text Bilal hello"))
        self.assertTrue(requires_explicit_messaging_app("whatsapp_call", "Call Sana"))
        self.assertTrue(requires_explicit_messaging_app("mobile_send_whatsapp", "Send a message to Ali"))
        # Explicitly named WhatsApp -> allowed to proceed (still subject to confirmation gate for send)
        self.assertFalse(requires_explicit_messaging_app("whatsapp_open_chat", "Open WhatsApp chat with Sana"))
        self.assertFalse(requires_explicit_messaging_app("whatsapp_send_message", "Send a WhatsApp message to Sana"))
        self.assertFalse(requires_explicit_messaging_app("mobile_send_whatsapp", "Message Ali on WA"))
        # Non-messaging tools unaffected
        self.assertFalse(requires_explicit_messaging_app("calculate", "What is 2+2?"))

    def test_all_message_send_tools_always_require_confirmation(self) -> None:
        gate = SafetyGate()
        for tool in ("whatsapp_send_message", "mobile_send_whatsapp"):
            for rec in ("", "me", "myself", "my phone", "Sana"):
                decision = gate.classify(tool, {"recipient": rec, "message": "dummy"})
                self.assertEqual(
                    decision.tier,
                    SafetyTier.DESTRUCTIVE,
                    f"{tool} with recipient={rec!r} must always require confirmation",
                )
        sms_decision = gate.classify("mobile_dial_or_sms", {"recipient": "Sana", "mode": "sms"})
        self.assertEqual(sms_decision.tier, SafetyTier.DESTRUCTIVE)

    def test_desktop_and_worker_prompts_require_asking_which_app(self) -> None:
        desk = build_system_prompt().lower()
        self.assertIn("without naming a specific messaging app", desk)
        self.assertIn("which app", desk)
        self.assertIn("never assume whatsapp", desk)
        self.assertIn("confirmation is always required before sending", desk)

        worker_src = (ROOT / "cloudflare-worker" / "worker.js").read_text(encoding="utf-8").lower()
        self.assertIn("without naming an app, ask which app to use", worker_src)
        self.assertIn("never open or send through a messaging app by assumption", worker_src)
        self.assertIn("explicit confirmation before sending", worker_src)

    def test_modified_python_modules_compile_cleanly(self) -> None:
        import py_compile

        for rel in (
            "config/system_prompt.py",
            "core/safety.py",
            "core/orchestrator.py",
            "core/memory.py",
            "core/action_verifier.py",
            "tools/calc_tools.py",
            "tools/web_actions.py",
        ):
            py_compile.compile(str(ROOT / rel), doraise=True)


if __name__ == "__main__":
    unittest.main()
