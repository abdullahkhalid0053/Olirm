# Olirm D1 Backup, Restore & Upgrade Runbook

Production D1 database: `nuvos-auth-db` (`01758162-2b17-4132-991d-69880ffc01bf`).
Canonical schema: [`cloudflare-worker/schema.sql`](../cloudflare-worker/schema.sql) (16 tables, including `admin_totp.pending_secret_enc` and `ai_usage_budget.last_accepted_nonce`).

> **SAFETY:** Never commit `.sql` dumps, `.sqlite` files, backup keys, or anything inside `backups/` to Git (`.gitignore` excludes `*.sql` except `cloudflare-worker/schema.sql`, and excludes `backups/`). Never run destructive SQL against production D1 during testing.

---

## 1. Automated Local Verification (Isolated Test DB Only)

Run the standalone backup, restore, destructive-recovery, and `main`-schema upgrade drill:

```powershell
node scripts/test_d1_backup_restore.mjs
```

What it verifies (strictly inside a temporary directory under `os.tmpdir()` using `--local` and a dummy DB ID — refuses `--remote` or production IDs):
1. Applies `cloudflare-worker/schema.sql` (16 tables) and seeds synthetic data.
2. Exports SQL via `wrangler d1 export --local` and computes its SHA-256 checksum.
3. Restores into a fresh local D1 database and verifies exact table list, per-table row counts, and row values.
4. Simulates destructive loss (`DELETE FROM chat_messages; DELETE FROM users;`) and recovers into a fresh database.
5. **Upgrade from `main` schema:** Initializes `main`'s pre-PR `admin_totp` (`secret_enc TEXT NOT NULL` with no default, no `pending_secret_enc`) and `ai_usage_budget` (no `last_accepted_nonce`) DDL, seeds active `enabled=1`, mid-setup `enabled=0`, and existing budget rows, runs `ensureSecuritySchema`'s `ALTER TABLE` migrations, runs the new setup/enable/quota SQL, exports, restores, and asserts exact parity.

---

## 2. Production D1 Backup (Before Every Deploy)

Run from `cloudflare-worker/` (PowerShell 5.1):

```powershell
# 1) Record current D1 Time Travel bookmark (instant point-in-time recovery)
npx wrangler d1 time-travel info nuvos-auth-db

# 2) Export full remote SQL backup into git-ignored backups/
New-Item -ItemType Directory -Force -Path ..\backups | Out-Null
$ts = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss")
$outSql = "..\backups\nuvos-auth-db-$ts.sql"
npx wrangler d1 export nuvos-auth-db --remote --output="$outSql"
Get-FileHash -Algorithm SHA256 "$outSql"
```

### Optional: Encrypted Backup at Rest (Windows DPAPI + AES-256-GCM + gzip)

`scripts/d1_backup_restore.py` (from PR #33) validates the SQL dump in an ephemeral SQLite DB, compresses with gzip, encrypts with AES-256-GCM using a DPAPI-protected 32-byte key, writes a SHA-256 manifest, and prunes old backup sets:

```powershell
# Store the key file OUTSIDE the repository (for example, under %LOCALAPPDATA%\Olirm\)
$keyFile = "$env:LOCALAPPDATA\Olirm\d1-backup.key"
python ..\scripts\d1_backup_restore.py backup-encrypted-sql "$outSql" "..\backups\encrypted" --key-file "$keyFile" --retain-count 14 --retain-days 14

# After confirming the encrypted backup succeeded, remove the plaintext SQL export:
Remove-Item -LiteralPath "$outSql" -Force
```

To verify/restore an encrypted backup into a local test SQLite file:
```powershell
python ..\scripts\d1_backup_restore.py restore-encrypted "..\backups\encrypted\<manifest>.manifest.json" "..\backups\restore-check.sqlite" --key-file "$keyFile"
```

---

## 3. Production D1 Restore Procedures

### Option A — Instant Rollback via Cloudflare D1 Time Travel (Preferred)
```powershell
# Check available bookmark or timestamp:
npx wrangler d1 time-travel info nuvos-auth-db

# Restore to the pre-deploy timestamp recorded earlier (verify carefully — overwrites writes after that timestamp):
npx wrangler d1 time-travel restore nuvos-auth-db --timestamp="<ISO8601_UTC_FROM_STEP_1>"
```

### Option B — Restore SQL Dump into a New / Staging D1 Database First
Always test restoring a dump into a separate staging database before touching production:
```powershell
npx wrangler d1 create nuvos-auth-db-staging
npx wrangler d1 execute nuvos-auth-db-staging --remote --file="..\backups\nuvos-auth-db-<timestamp>.sql"
```
Verify row counts across all 16 tables match before switching any binding or re-running against production.
