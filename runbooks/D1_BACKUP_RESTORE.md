# Olirm D1 Backup & Restore Procedure

> **Safety rule:** Never run restore drills or destructive SQL against the production database (`nuvos-auth-db`, ID `01758162-2b17-4132-991d-69880ffc01bf`). Always store exported `.sql` dumps inside `backups/` (gitignored) or encrypted offline storage — never commit them to git.

## 1. Automated Local Test Drill (No Production Access)

Run this anytime to verify `cloudflare-worker/schema.sql` plus `wrangler d1 export` / restore / recovery on an isolated temporary local D1 database:

```powershell
node scripts/test_d1_backup_restore.mjs
```

The script refuses to run if `nuvos-auth-db`, the production database UUID, or `--remote` appears in arguments, creates a fresh database in `os.tmpdir()`, exports a SQL dump with SHA-256 verification, restores it into a clean database, simulates data loss, recovers into a third database, and cleans up all temporary files.

## 2. Production Backup (Before Every Release or Schema Change)

Run from `cloudflare-worker/`:

```powershell
New-Item -ItemType Directory -Force -Path ..\backups | Out-Null
$ts = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss")
$out = "..\backups\nuvos-auth-db-$ts.sql"

# 1) Save current D1 Time Travel bookmark for instant point-in-time rollback
npx wrangler d1 time-travel info nuvos-auth-db

# 2) Export full remote SQL snapshot
npx wrangler d1 export nuvos-auth-db --remote --output=$out

# 3) Record SHA-256 checksum and file size
Get-FileHash -Algorithm SHA256 $out | Format-List
Get-Item $out | Select-Object Name, Length, LastWriteTime

# 4) Verify dump contains expected core tables (without printing user data)
Select-String -Path $out -Pattern '^CREATE TABLE' | Select-Object -ExpandProperty Line
```

Store the `.sql` dump and its SHA-256 hash in a private encrypted backup location (do **not** upload to GitHub or `docs/`).

## 3. Optional Remote Staging Restore Drill (Separate DB)

To practice a full remote restore without touching production:

```powershell
# Create a temporary separate database
npx wrangler d1 create olirm-restore-drill-db

# Import the exported backup into the SEPARATE drill database only
npx wrangler d1 execute olirm-restore-drill-db --remote --file="..\backups\nuvos-auth-db-$ts.sql"

# Verify row counts on the drill database
npx wrangler d1 execute olirm-restore-drill-db --remote --command "SELECT 'users' AS tbl, COUNT(*) AS cnt FROM users UNION ALL SELECT 'sessions', COUNT(*) FROM sessions UNION ALL SELECT 'chat_conversations', COUNT(*) FROM chat_conversations UNION ALL SELECT 'admin_totp', COUNT(*) FROM admin_totp;"

# Clean up the temporary drill database when finished
npx wrangler d1 delete olirm-restore-drill-db
```

## 4. Production Disaster Recovery

### Option A — Fastest: Cloudflare D1 Time Travel (within retention window)
```powershell
npx wrangler d1 time-travel restore nuvos-auth-db --bookmark="<SAVED_BOOKMARK>"
```
Confirm the bookmark timestamp from Step 2 before executing.

### Option B — Full Restore from Exported `.sql` Dump
1. Create a fresh D1 database: `npx wrangler d1 create nuvos-auth-db-recovered`
2. Verify checksum matches: `Get-FileHash -Algorithm SHA256 <dump>.sql`
3. Import into the new database: `npx wrangler d1 execute nuvos-auth-db-recovered --remote --file="<dump>.sql"`
4. Verify table row counts match expected totals.
5. Update `database_name` and `database_id` in `cloudflare-worker/wrangler.jsonc` to point `DB` at the recovered database and redeploy the Worker. Keep the old database intact until post-recovery checks pass.
