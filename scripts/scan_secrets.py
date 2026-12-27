#!/usr/bin/env python3
"""Redacted secret scanner for Olirm working tree and full Git history.

SECURITY INVARIANT: This script NEVER prints matched secret values or line
contents. It outputs only commit hashes (or 'working-tree'), file paths, and
rule names.
"""

from __future__ import annotations

import argparse
from pathlib import Path
import re
import subprocess
import sys

SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("google_api_key", re.compile(r"AIza[0-9A-Za-z_-]{35}")),
    ("openai_api_key", re.compile(r"sk-(?:proj-|live-|test-)?[0-9A-Za-z_-]{20,}")),
    ("github_pat", re.compile(r"gh[pousr]_[0-9A-Za-z]{20,}")),
    ("aws_access_key", re.compile(r"AKIA[0-9A-Z]{16}")),
    ("private_key_block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("resend_api_key", re.compile(r"\bre_[0-9A-Za-z]{20,}")),
    ("nvidia_api_key", re.compile(r"nvapi-[0-9A-Za-z_-]{20,}")),
    ("twilio_sid_or_key", re.compile(r"\b(?:AC|SK)[0-9a-f]{32}\b")),
    (
        "slack_webhook",
        re.compile(r"https://hooks\.slack\.com/services/T[0-9A-Z]+/B[0-9A-Z]+/[0-9A-Za-z]+"),
    ),
    (
        "discord_webhook",
        re.compile(r"https://discord(?:app)?\.com/api/webhooks/[0-9]+/[0-9A-Za-z_-]+"),
    ),
]

SUSPICIOUS_FILE_RE = re.compile(
    r"(^|/)\.env($|\.(?!example$))|secret|credential|\.pem$|\.key$|id_rsa|wrangler-account\.json",
    re.IGNORECASE,
)

SKIP_EXTS = {
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".svg",
    ".ico",
    ".pdf",
    ".zip",
    ".woff",
    ".woff2",
    ".ttf",
    ".mp3",
    ".wav",
    ".onnx",
    ".pt",
    ".bin",
}


def scan_text_redacted(text: str, location: str, file_path: str) -> list[tuple[str, str, str]]:
    """Return unique (location, file_path, rule_name) tuples without matched values."""
    hits: set[tuple[str, str, str]] = set()
    for name, rx in SECRET_PATTERNS:
        if rx.search(text):
            hits.add((location, file_path, name))
    return sorted(hits)


def is_suspicious_filename(file_path: str) -> bool:
    norm = file_path.replace("\\", "/")
    if ".env.example" in norm:
        return False
    low = norm.lower()
    if any(tok in low for tok in ("security", "scan_secrets")):
        return False
    return bool(SUSPICIOUS_FILE_RE.search(norm))


def scan_working_tree(root: Path) -> list[tuple[str, str, str]]:
    findings: set[tuple[str, str, str]] = set()
    try:
        tracked = subprocess.check_output(
            ["git", "ls-files"], cwd=str(root), text=True, stderr=subprocess.DEVNULL
        ).splitlines()
    except Exception:
        tracked = []

    for rel in tracked:
        if is_suspicious_filename(rel):
            findings.add(("working-tree", rel, "suspicious_filename"))
        full = root / rel
        if not full.is_file() or full.suffix.lower() in SKIP_EXTS:
            continue
        try:
            if full.stat().st_size > 2 * 1024 * 1024:
                continue
            txt = full.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        for item in scan_text_redacted(txt, "working-tree", rel):
            findings.add(item)
    return sorted(findings)


def scan_git_history(root: Path) -> list[tuple[str, str, str]]:
    findings: set[tuple[str, str, str]] = set()

    files_ever = subprocess.check_output(
        ["git", "log", "--all", "--pretty=format:", "--name-only"],
        cwd=str(root),
        text=True,
        stderr=subprocess.DEVNULL,
    ).splitlines()
    for f in sorted({x.strip() for x in files_ever if x.strip()}):
        if is_suspicious_filename(f):
            findings.add(("git-history", f, "suspicious_filename"))

    proc = subprocess.Popen(
        ["git", "log", "--all", "-p", "--no-color"],
        cwd=str(root),
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    assert proc.stdout is not None
    cur_commit = "unknown"
    cur_file = "unknown"
    for line in proc.stdout:
        if line.startswith("commit "):
            cur_commit = line.split()[1][:12]
            cur_file = "unknown"
        elif line.startswith("+++ b/"):
            cur_file = line[6:].strip()
        elif line.startswith("+") and not line.startswith("+++"):
            for name, rx in SECRET_PATTERNS:
                if rx.search(line):
                    findings.add((cur_commit, cur_file, name))
    proc.wait()
    return sorted(findings)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Redacted secret scanner for Olirm.")
    parser.add_argument(
        "--git-history",
        action="store_true",
        help="Scan every commit across all Git refs in addition to working tree.",
    )
    parser.add_argument(
        "--root",
        default=str(Path(__file__).resolve().parent.parent),
        help="Repository root path.",
    )
    args = parser.parse_args(argv)
    root = Path(args.root).resolve()

    findings = scan_working_tree(root)
    if args.git_history:
        findings = sorted(set(findings) | set(scan_git_history(root)))

    if not findings:
        mode = "working-tree + git-history" if args.git_history else "working-tree"
        print(f"SECRET_SCAN_OK ({mode}): 0 findings")
        return 0

    print(f"SECRET_SCAN_FAIL: {len(findings)} redacted finding(s)")
    for loc, path, rule in findings:
        print(f"  commit={loc} file={path} rule={rule}")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
