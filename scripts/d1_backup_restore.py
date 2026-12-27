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
import base64
from contextlib import closing
from datetime import datetime, timedelta, timezone
import getpass
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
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


ENC_MAGIC = b"OLIRMENC1"
ENC_AAD = b"olirm-d1-backup-v1"
RECOVERY_KEY_MAGIC = b"OLIRMKEY1"
RECOVERY_KEY_AAD = b"olirm-d1-recovery-key-v1"
RECOVERY_PBKDF2_ITERS = 600_000


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def protect_key_dpapi(raw_key: bytes) -> bytes:
    """Protect key bytes using Windows DPAPI (CurrentUser scope)."""
    if sys.platform != "win32":
        raise RuntimeError("DPAPI is only available on Windows.")
    import ctypes
    from ctypes import wintypes

    class DATA_BLOB(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    in_buf = ctypes.create_string_buffer(raw_key, len(raw_key))
    in_blob = DATA_BLOB(len(raw_key), ctypes.cast(in_buf, ctypes.POINTER(ctypes.c_char)))
    out_blob = DATA_BLOB()
    if not crypt32.CryptProtectData(
        ctypes.byref(in_blob), "Olirm D1 Backup Key", None, None, None, 0, ctypes.byref(out_blob)
    ):
        raise ctypes.WinError()
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


def unprotect_key_dpapi(protected: bytes) -> bytes:
    """Unprotect Windows DPAPI (CurrentUser scope) key bytes."""
    if sys.platform != "win32":
        raise RuntimeError("DPAPI is only available on Windows.")
    import ctypes
    from ctypes import wintypes

    class DATA_BLOB(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

    crypt32 = ctypes.windll.crypt32
    kernel32 = ctypes.windll.kernel32
    in_buf = ctypes.create_string_buffer(protected, len(protected))
    in_blob = DATA_BLOB(len(protected), ctypes.cast(in_buf, ctypes.POINTER(ctypes.c_char)))
    out_blob = DATA_BLOB()
    if not crypt32.CryptUnprotectData(
        ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)
    ):
        raise ctypes.WinError()
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        kernel32.LocalFree(out_blob.pbData)


def ensure_dpapi_key(key_file: Path | str) -> bytes:
    """Load an existing DPAPI-protected 32-byte key, or generate and save one."""
    k_path = Path(key_file).resolve()
    k_path.parent.mkdir(parents=True, exist_ok=True)
    if k_path.is_file():
        raw = unprotect_key_dpapi(k_path.read_bytes())
        if len(raw) != 32:
            raise ValueError("Unprotected backup key must be 32 bytes.")
        return raw
    raw = os.urandom(32)
    k_path.write_bytes(protect_key_dpapi(raw))
    return raw


def protect_key_passphrase(raw_key: bytes, passphrase: str) -> bytes:
    """Wrap a 32-byte backup key with PBKDF2-HMAC-SHA256 + AES-256-GCM (cross-platform)."""
    if len(raw_key) != 32:
        raise ValueError("Backup key must be exactly 32 bytes.")
    if not passphrase or len(passphrase) < 12:
        raise ValueError("Recovery passphrase must be at least 12 characters.")
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    salt = os.urandom(16)
    nonce = os.urandom(12)
    kek = hashlib.pbkdf2_hmac("sha256", passphrase.encode("utf-8"), salt, RECOVERY_PBKDF2_ITERS, dklen=32)
    ct = AESGCM(kek).encrypt(nonce, raw_key, RECOVERY_KEY_AAD)
    return RECOVERY_KEY_MAGIC + salt + nonce + ct


def unprotect_key_passphrase(blob: bytes, passphrase: str) -> bytes:
    """Unwrap a portable passphrase-protected backup key (zero DPAPI dependency)."""
    min_len = len(RECOVERY_KEY_MAGIC) + 16 + 12 + 16
    if not blob.startswith(RECOVERY_KEY_MAGIC) or len(blob) <= min_len:
        raise ValueError("Invalid recovery key file format.")
    if not passphrase:
        raise ValueError("Recovery passphrase is required.")
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    off = len(RECOVERY_KEY_MAGIC)
    salt = blob[off : off + 16]
    nonce = blob[off + 16 : off + 28]
    ct = blob[off + 28 :]
    kek = hashlib.pbkdf2_hmac("sha256", passphrase.encode("utf-8"), salt, RECOVERY_PBKDF2_ITERS, dklen=32)
    try:
        raw = AESGCM(kek).decrypt(nonce, ct, RECOVERY_KEY_AAD)
    except Exception as exc:
        raise ValueError("Failed to decrypt recovery key (wrong passphrase or corrupted file).") from exc
    if len(raw) != 32:
        raise ValueError("Decrypted recovery key must be 32 bytes.")
    return raw


def write_raw_key_file(raw_key: bytes, out_path: Path | str) -> Path:
    """Write a portable Base64URL recovery key file (never logs or prints the key)."""
    if len(raw_key) != 32:
        raise ValueError("Backup key must be exactly 32 bytes.")
    dest = Path(out_path).resolve()
    dest.parent.mkdir(parents=True, exist_ok=True)
    b64 = base64.urlsafe_b64encode(raw_key).decode("ascii").rstrip("=")
    lines = [
        "# Olirm D1 Backup Recovery Key (AES-256-GCM, 32 bytes Base64URL)",
        "# Move this value into your password manager / offline backup, then delete this file.",
        "# NEVER commit this file or store it in the same cloud folder as your backups.",
        f"KEY={b64}",
        "",
    ]
    dest.write_text("\n".join(lines), encoding="utf-8")
    return dest


def read_raw_key_file(key_path: Path | str) -> bytes:
    """Read a portable Base64URL recovery key file (zero DPAPI dependency)."""
    src = Path(key_path).resolve()
    if not src.is_file():
        raise FileNotFoundError(f"Raw key file not found: {src}")
    for line in src.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        val = s.split("=", 1)[1].strip() if s.startswith("KEY=") else s
        padded = val + "=" * ((4 - (len(val) % 4)) % 4)
        raw = base64.urlsafe_b64decode(padded.encode("ascii"))
        if len(raw) != 32:
            raise ValueError("Raw recovery key must decode to exactly 32 bytes.")
        return raw
    raise ValueError("No KEY= entry found in raw key file.")


def encrypt_bytes_aesgcm(plaintext: bytes, key: bytes) -> bytes:
    """Encrypt bytes with AES-256-GCM (magic header + 12-byte nonce + ciphertext+tag)."""
    if len(key) != 32:
        raise ValueError("AES-256-GCM key must be exactly 32 bytes.")
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    nonce = os.urandom(12)
    ct = AESGCM(key).encrypt(nonce, plaintext, ENC_AAD)
    return ENC_MAGIC + nonce + ct


def decrypt_bytes_aesgcm(blob: bytes, key: bytes) -> bytes:
    """Decrypt bytes encrypted by encrypt_bytes_aesgcm."""
    if len(key) != 32:
        raise ValueError("AES-256-GCM key must be exactly 32 bytes.")
    if not blob.startswith(ENC_MAGIC) or len(blob) <= len(ENC_MAGIC) + 12 + 16:
        raise ValueError("Invalid encrypted backup format.")
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    offset = len(ENC_MAGIC)
    nonce = blob[offset : offset + 12]
    ct = blob[offset + 12 :]
    try:
        return AESGCM(key).decrypt(nonce, ct, ENC_AAD)
    except Exception as exc:
        raise ValueError("Failed to decrypt backup (wrong key or tampered ciphertext).") from exc


def prune_old_backups(
    backup_dir: Path | str,
    *,
    retain_count: int = 14,
    retain_days: int = 14,
) -> list[str]:
    """Delete oldest backup sets exceeding retain_count or retain_days."""
    out_dir = Path(backup_dir).resolve()
    if not out_dir.is_dir():
        return []
    manifests = sorted(
        out_dir.glob("*.manifest.json"),
        key=lambda p: p.name,
        reverse=True,
    )
    cutoff = datetime.now(timezone.utc) - timedelta(days=max(1, int(retain_days)))
    removed: list[str] = []
    for idx, m_path in enumerate(manifests):
        delete_it = idx >= max(1, int(retain_count))
        meta: dict[str, Any] = {}
        try:
            meta = json.loads(m_path.read_text(encoding="utf-8"))
            ts_str = str(meta.get("created_at_utc") or "")
        except Exception:
            ts_str = ""
        if not delete_it and ts_str:
            try:
                created_dt = datetime.strptime(ts_str, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
                if created_dt < cutoff:
                    delete_it = True
            except ValueError:
                pass
        if delete_it:
            for key_name in ("encrypted_file", "sql_dump_file", "snapshot_file"):
                fn = meta.get(key_name)
                if fn:
                    fp = out_dir / str(fn)
                    if fp.is_file():
                        fp.unlink()
                        removed.append(fp.name)
            m_path.unlink()
            removed.append(m_path.name)
    return removed


def backup_encrypted_sql_file(
    sql_path: Path | str,
    backup_dir: Path | str,
    key: bytes,
    *,
    label: str = "nuvos-auth-db",
    retain_count: int = 14,
    retain_days: int = 14,
    mirror_dir: Path | str | None = None,
) -> Path:
    """Validate a SQL dump via ephemeral SQLite restore, gzip+AES-256-GCM encrypt, mirror if set, and prune old sets."""
    src_sql = Path(sql_path).resolve()
    out_dir = Path(backup_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    if not src_sql.is_file():
        raise FileNotFoundError(f"SQL export not found: {src_sql}")

    raw_sql = src_sql.read_bytes()
    sql_text = raw_sql.decode("utf-8")
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_db = Path(tmpdir) / "verify.sqlite"
        with closing(sqlite3.connect(str(tmp_db))) as conn:
            conn.executescript(sql_text)
            conn.commit()
            table_counts = _collect_table_counts(conn)

    compressed = gzip.compress(raw_sql, compresslevel=9)
    ciphertext = encrypt_bytes_aesgcm(compressed, key)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    prefix = f"{label}-{stamp}"
    enc_path = out_dir / f"{prefix}.sql.gz.enc"
    manifest_path = out_dir / f"{prefix}.manifest.json"
    enc_path.write_bytes(ciphertext)

    manifest = {
        "schema_version": 2,
        "encrypted": True,
        "cipher": "AES-256-GCM+gzip",
        "created_at_utc": stamp[:15] + "Z",
        "encrypted_file": enc_path.name,
        "ciphertext_sha256": _sha256_bytes(ciphertext),
        "ciphertext_bytes": len(ciphertext),
        "plaintext_sha256": _sha256_bytes(raw_sql),
        "plaintext_bytes": len(raw_sql),
        "table_counts": table_counts,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    prune_old_backups(out_dir, retain_count=retain_count, retain_days=retain_days)
    if mirror_dir:
        m_dir = Path(mirror_dir).resolve()
        m_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(enc_path, m_dir / enc_path.name)
        shutil.copy2(manifest_path, m_dir / manifest_path.name)
        prune_old_backups(m_dir, retain_count=retain_count, retain_days=retain_days)
    return manifest_path


def restore_encrypted_backup(
    manifest_path: Path | str,
    target_db_path: Path | str,
    key: bytes,
) -> dict[str, Any]:
    """Verify ciphertext SHA-256, decrypt, decompress, verify plaintext SHA-256, restore, and check row counts."""
    m_path = Path(manifest_path).resolve()
    if not m_path.is_file():
        raise FileNotFoundError(f"Backup manifest not found: {m_path}")
    manifest = json.loads(m_path.read_text(encoding="utf-8"))
    if not manifest.get("encrypted"):
        raise ValueError("Manifest is not an encrypted backup.")
    enc_path = m_path.parent / manifest["encrypted_file"]
    if not enc_path.is_file():
        raise ValueError(f"Encrypted backup file missing: {enc_path.name}")

    ciphertext = enc_path.read_bytes()
    if _sha256_bytes(ciphertext) != manifest["ciphertext_sha256"]:
        raise ValueError("Encrypted backup SHA-256 mismatch (tampered or corrupted).")
    compressed = decrypt_bytes_aesgcm(ciphertext, key)
    raw_sql = gzip.decompress(compressed)
    if _sha256_bytes(raw_sql) != manifest["plaintext_sha256"]:
        raise ValueError("Decrypted SQL SHA-256 mismatch.")

    target = Path(target_db_path).resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        target.unlink()
    with closing(sqlite3.connect(str(target))) as conn:
        conn.executescript(raw_sql.decode("utf-8"))
        conn.commit()
        restored_counts = _collect_table_counts(conn)

    expected_counts = manifest["table_counts"]
    if restored_counts != expected_counts:
        raise ValueError(
            f"Restored table row counts mismatch: expected={expected_counts}, actual={restored_counts}"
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

    p_enc = sub.add_parser(
        "backup-encrypted-sql",
        help="Validate, gzip+AES-256-GCM encrypt a SQL export using a DPAPI key, mirror if configured, and prune old backups.",
    )
    p_enc.add_argument("sql_path")
    p_enc.add_argument("backup_dir")
    p_enc.add_argument("--key-file", required=True)
    p_enc.add_argument("--label", default="nuvos-auth-db")
    p_enc.add_argument("--retain-count", type=int, default=14)
    p_enc.add_argument("--retain-days", type=int, default=14)
    p_enc.add_argument("--mirror-dir", default=None)

    p_exp = sub.add_parser(
        "export-recovery-key",
        help="Export a DPAPI-protected backup key to a portable recovery file (never prints the key).",
    )
    p_exp.add_argument("--key-file", required=True)
    exp_out = p_exp.add_mutually_exclusive_group(required=True)
    exp_out.add_argument("--out-raw", default=None)
    exp_out.add_argument("--out-encrypted", default=None)
    p_exp.add_argument("--passphrase-env", default=None)

    p_eres = sub.add_parser(
        "restore-encrypted",
        help="Verify, decrypt, and restore an encrypted backup manifest into a target SQLite DB.",
    )
    p_eres.add_argument("manifest_path")
    p_eres.add_argument("target_db")
    eres_key = p_eres.add_mutually_exclusive_group(required=True)
    eres_key.add_argument("--key-file", default=None)
    eres_key.add_argument("--raw-key-file", default=None)
    eres_key.add_argument("--recovery-key-file", default=None)
    p_eres.add_argument("--passphrase-env", default=None)

    p_prune = sub.add_parser("prune", help="Prune old backups by count and age.")
    p_prune.add_argument("backup_dir")
    p_prune.add_argument("--retain-count", type=int, default=14)
    p_prune.add_argument("--retain-days", type=int, default=14)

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
    elif args.cmd == "backup-encrypted-sql":
        key = ensure_dpapi_key(args.key_file)
        manifest = backup_encrypted_sql_file(
            args.sql_path,
            args.backup_dir,
            key,
            label=args.label,
            retain_count=args.retain_count,
            retain_days=args.retain_days,
            mirror_dir=args.mirror_dir,
        )
        meta = json.loads(manifest.read_text(encoding="utf-8"))
        out_payload: dict[str, Any] = {
            "ok": True,
            "manifest": str(manifest),
            "encrypted_file": meta["encrypted_file"],
            "ciphertext_bytes": meta["ciphertext_bytes"],
            "plaintext_bytes": meta["plaintext_bytes"],
            "table_counts": meta["table_counts"],
        }
        if args.mirror_dir:
            out_payload["mirror_dir"] = str(Path(args.mirror_dir).resolve())
        print(json.dumps(out_payload, indent=2))
    elif args.cmd == "export-recovery-key":
        k_path = Path(args.key_file).resolve()
        if not k_path.is_file():
            raise FileNotFoundError(f"DPAPI key file not found: {k_path}")
        raw_key = ensure_dpapi_key(k_path)
        if args.out_raw:
            dest = write_raw_key_file(raw_key, args.out_raw)
            print(json.dumps({"ok": True, "out": str(dest), "format": "raw-base64url"}, indent=2))
        else:
            pw = os.environ.get(args.passphrase_env, "") if args.passphrase_env else getpass.getpass("Recovery passphrase (min 12 chars): ")
            dest = Path(args.out_encrypted).resolve()
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(protect_key_passphrase(raw_key, pw))
            print(json.dumps({"ok": True, "out": str(dest), "format": "passphrase-aes256gcm"}, indent=2))
    elif args.cmd == "restore-encrypted":
        if args.key_file:
            key = ensure_dpapi_key(args.key_file)
        elif args.raw_key_file:
            key = read_raw_key_file(args.raw_key_file)
        else:
            pw = os.environ.get(args.passphrase_env, "") if args.passphrase_env else getpass.getpass("Recovery passphrase: ")
            key = unprotect_key_passphrase(Path(args.recovery_key_file).read_bytes(), pw)
        summary = restore_encrypted_backup(args.manifest_path, args.target_db, key)
        print(json.dumps(summary, indent=2))
    elif args.cmd == "prune":
        removed = prune_old_backups(
            args.backup_dir, retain_count=args.retain_count, retain_days=args.retain_days
        )
        print(json.dumps({"ok": True, "removed_files": removed}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
