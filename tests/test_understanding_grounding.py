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


if __name__ == "__main__":
    unittest.main()
