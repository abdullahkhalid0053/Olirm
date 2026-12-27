#!/usr/bin/env python3
"""Olirm D1/SQLite backup, integrity verification, and restore utility.

Provides:
- Canonical D1 schema SQL matching cloudflare-worker/worker.js.
- Local SQLite online snapshot + deterministic SQL dump + SHA-256 manifest.
- Tamper-evident backup verification before restore.
- Exact per-table row-count verification after restore.
- Safe command generator for manual Cloudflare D1 export/restore (never runs
  automatically against production).
"""

from __future__ import annotations

import argparse
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3
from typing import Any

D1_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  login_id TEXT UNIQUE NOT NULL,
  email TEXT,
  full_name TEXT,
  password_hash TEXT,
  password_salt TEXT,
  provider TEXT NOT NULL,
  provider_sub TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  email_verified INTEGER NOT NULL DEFAULT 0,
  email_verification_required INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  device_label TEXT NOT NULL DEFAULT '',
  last_seen_at INTEGER,
  mfa_verified_at INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS login_attempts (
  login_id TEXT PRIMARY KEY,
  failed_count INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  blocked_until INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS security_events (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  login_id TEXT,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  ip_hash TEXT,
  country TEXT,
  details TEXT,
  created_at INTEGER NOT NULL,
  seq INTEGER,
  prev_hash TEXT NOT NULL DEFAULT '',
  entry_hash TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS security_events_archive (
  day_key TEXT NOT NULL,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  event_count INTEGER NOT NULL,
  archived_at INTEGER NOT NULL,
  PRIMARY KEY (day_key, event_type, severity)
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  return_to TEXT NOT NULL,
  code_verifier TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_totp (
  user_id TEXT PRIMARY KEY,
  secret_enc TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  recovery_codes_json TEXT,
  last_step INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage_budget (
  period_key TEXT PRIMARY KEY,
  request_count INTEGER NOT NULL DEFAULT 0,
  estimated_cost_microusd INTEGER NOT NULL DEFAULT 0,
  warn_sent INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_stats_mv (
  metric_key TEXT PRIMARY KEY,
  metric_value INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  fact_key TEXT NOT NULL,
  fact_value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY,
  design_theme TEXT NOT NULL DEFAULT 'light',
  voice_name TEXT NOT NULL DEFAULT 'Achernar',
  mode TEXT NOT NULL DEFAULT 'assistant',
  updated_at INTEGER NOT NULL
);
"""


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _collect_table_counts(conn: sqlite3.Connection) -> dict[str, int]:
    tables = [
        row[0]
        for row in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        ).fetchall()
    ]
    counts: dict[str, int] = {}
    for table in tables:
        safe_ident = '"' + table.replace('"', '""') + '"'
        counts[table] = int(conn.execute(f"SELECT COUNT(*) FROM {safe_ident}").fetchone()[0])
    return counts


def init_schema(db_path: Path | str) -> None:
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(str(path))) as conn:
        conn.executescript(D1_SCHEMA_SQL)
        conn.commit()


def backup_sqlite_db(
    source_db_path: Path | str,
    backup_dir: Path | str,
    *,
    label: str = "olirm-d1-backup",
) -> Path:
    src_path = Path(source_db_path).resolve()
    out_dir = Path(backup_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    if not src_path.is_file():
        raise FileNotFoundError(f"Source database not found: {src_path}")

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    prefix = f"{label}-{stamp}"
    snap_path = out_dir / f"{prefix}.sqlite"
    sql_path = out_dir / f"{prefix}.sql"
    manifest_path = out_dir / f"{prefix}.manifest.json"

    with closing(sqlite3.connect(str(src_path))) as src_conn:
        with closing(sqlite3.connect(str(snap_path))) as snap_conn:
            src_conn.backup(snap_conn)
        sql_lines = list(src_conn.iterdump())
        sql_path.write_text("\n".join(sql_lines) + "\n", encoding="utf-8")
        table_counts = _collect_table_counts(src_conn)

    manifest = {
        "schema_version": 1,
        "created_at_utc": stamp,
        "source_name": src_path.name,
        "snapshot_file": snap_path.name,
        "snapshot_sha256": _sha256_file(snap_path),
        "sql_dump_file": sql_path.name,
        "sql_dump_sha256": _sha256_file(sql_path),
        "table_counts": table_counts,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return manifest_path


def verify_backup(manifest_path: Path | str) -> dict[str, Any]:
    m_path = Path(manifest_path).resolve()
    if not m_path.is_file():
        raise FileNotFoundError(f"Backup manifest not found: {m_path}")
    manifest = json.loads(m_path.read_text(encoding="utf-8"))
    base = m_path.parent
    snap_path = base / manifest["snapshot_file"]
    sql_path = base / manifest["sql_dump_file"]

    if not snap_path.is_file():
        raise ValueError(f"Snapshot file missing: {snap_path.name}")
    if not sql_path.is_file():
        raise ValueError(f"SQL dump file missing: {sql_path.name}")

    actual_snap = _sha256_file(snap_path)
    actual_sql = _sha256_file(sql_path)
    if actual_snap != manifest["snapshot_sha256"]:
        raise ValueError("Snapshot SHA-256 checksum mismatch (possible tampering or corruption).")
    if actual_sql != manifest["sql_dump_sha256"]:
        raise ValueError("SQL dump SHA-256 checksum mismatch (possible tampering or corruption).")

    return manifest


def restore_sqlite_db(manifest_path: Path | str, target_db_path: Path | str) -> dict[str, Any]:
    manifest = verify_backup(manifest_path)
    m_path = Path(manifest_path).resolve()
    sql_path = m_path.parent / manifest["sql_dump_file"]
    target = Path(target_db_path).resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        target.unlink()

    sql_text = sql_path.read_text(encoding="utf-8")
    with closing(sqlite3.connect(str(target))) as conn:
        conn.executescript(sql_text)
        conn.commit()
        restored_counts = _collect_table_counts(conn)

    expected_counts = manifest["table_counts"]
    if restored_counts != expected_counts:
        raise ValueError(
            f"Restored table row counts do not match manifest: expected={expected_counts}, actual={restored_counts}"
        )

    return {
        "ok": True,
        "restored_to": str(target),
        "table_counts": restored_counts,
        "manifest_created_at_utc": manifest["created_at_utc"],
    }


def build_wrangler_d1_commands(
    db_name: str = "nuvos-auth-db",
    backup_file: str = "olirm-d1-backup.sql",
) -> dict[str, str]:
    """Return manual Cloudflare D1 export/restore commands (never executed here)."""
    return {
        "export_remote": f"npx wrangler d1 export {db_name} --remote --output {backup_file}",
        "time_travel_info": f"npx wrangler d1 time-travel info {db_name}",
        "restore_to_staging": f"npx wrangler d1 execute {db_name}-staging --remote --file={backup_file}",
        "restore_time_travel": f"npx wrangler d1 time-travel restore {db_name} --timestamp=<ISO8601_UTC>",
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Olirm D1/SQLite backup & restore utility.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_init = sub.add_parser("init-schema", help="Initialize a local SQLite DB with D1 schema.")
    p_init.add_argument("db_path")

    p_bak = sub.add_parser("backup", help="Back up a local SQLite DB with SHA-256 manifest.")
    p_bak.add_argument("source_db")
    p_bak.add_argument("backup_dir")
    p_bak.add_argument("--label", default="olirm-d1-backup")

    p_ver = sub.add_parser("verify", help="Verify backup manifest checksums.")
    p_ver.add_argument("manifest_path")

    p_res = sub.add_parser("restore", help="Verify and restore SQL dump into a target SQLite DB.")
    p_res.add_argument("manifest_path")
    p_res.add_argument("target_db")

    p_cmd = sub.add_parser("wrangler-commands", help="Print manual Cloudflare D1 backup/restore commands.")
    p_cmd.add_argument("--db-name", default="nuvos-auth-db")
    p_cmd.add_argument("--backup-file", default="olirm-d1-backup.sql")

    args = parser.parse_args(argv)
    if args.cmd == "init-schema":
        init_schema(args.db_path)
        print(f"Initialized schema: {args.db_path}")
    elif args.cmd == "backup":
        manifest = backup_sqlite_db(args.source_db, args.backup_dir, label=args.label)
        print(f"Backup manifest created: {manifest}")
    elif args.cmd == "verify":
        manifest = verify_backup(args.manifest_path)
        print(json.dumps({"ok": True, "table_counts": manifest["table_counts"]}, indent=2))
    elif args.cmd == "restore":
        summary = restore_sqlite_db(args.manifest_path, args.target_db)
        print(json.dumps(summary, indent=2))
    elif args.cmd == "wrangler-commands":
        print(json.dumps(build_wrangler_d1_commands(args.db_name, args.backup_file), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
