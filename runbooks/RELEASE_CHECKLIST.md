# Olirm Security Hardening Release Checklist

> **Deployment Rule (Mandatory)**
> Always deploy Cloudflare Workers (`nuvos-voice-api`) and Cloudflare Pages (`olirm`) **only from a clean, updated checkout of `main`** (`git status` clean, synced with `origin/main`). **Never** patch, hotfix, or edit a live deployed bundle directly. If a live bundle was patched in an emergency, immediately redeploy cleanly from `main` so source code, bundle hashes, and source maps match.

This runbook reflects the **verified live production state** checked read-only on **2026-12-27 UTC** and covers safely releasing the `security/port-e2345c9-hardening` pull request (porting the remaining improvements from `e2345c9` onto `main` `3320621` / PR #34).

> **CRITICAL SECRET SAFETY — DO NOT REPLACE EXISTING SECRETS**
> All 13 Worker secrets below are **already configured** in production. **DO NOT** replace, rotate, or re-enter any existing secret — especially **`PASSWORD_PEPPER`**, **`DATA_ENCRYPTION_KEY`**, or **`CSRF_SECRET`**. Rotating `PASSWORD_PEPPER` breaks password logins, rotating `DATA_ENCRYPTION_KEY` makes existing encrypted chats/memories/TOTP secrets unreadable, and rotating `CSRF_SECRET` invalidates active CSRF cookies and signs everyone out of mutating calls.

---

## Verified Live Production State (2026-12-27 UTC)

| Component | Live Version / ID | Commit / Source | Notes |
| --- | --- | --- | --- |
| **Cloudflare Worker (`nuvos-voice-api`)** | **`253de03f-6c61-41b2-a2f8-764f93cbe20c`** | `fb24721` (deployed `2026-12-27T20:56:18Z`) | Includes PR #32 + PR #33 `safeFetch` `redirect: "manual"` + `upsertOAuthUser` `ensureSecuritySchema` fix |
| **Previous Worker (safe rollback)** | `f41fc8cc-dc06-4049-a7ae-6d89943519ea` | `c388197` (PR #33) | Has `safeFetch` fix, lacks `fb24721` `upsertOAuthUser` schema/error-log fix |
| **Older Worker (DO NOT roll back to)** | `97a2a136-f437-4ebf-b7c7-c8809f467d6a` | `1ff2499` (PR #32) | **Contains `safeFetch` `redirect: "error"` bug on Cloudflare Workers — breaks outbound HTTPS/Google OAuth** |
| **Cloudflare Pages (`olirm` / `https://olirm.pages.dev`)** | **`77603b6e-6949-4f78-a6fd-ac10872f4a01`** | `3320621` (PR #34) | Serves `app.js?v=45`, `olirm-shell-v49`, hierarchical Search menu & right-side rail; no in-app Admin 2FA UI yet. `Git Provider: No` (manual deploy only) |
| **Previous Cloudflare Pages** | `b618ab50-d5c6-4112-aac4-eee4b6588048` | `1ff2499` (PR #32) | Earlier fallback (`app.js?v=44`, `olirm-shell-v48`) |
| **GitHub Pages (`https://abdullahkhalid0053.github.io/Olirm/`)** | Auto-builds from `main:/docs` | `main` | Merging to `main` triggers rebuild (~3.5–4.5 min for `docs/resources/`). **Never place runbooks in `docs/`.** |
| **D1 Database (`nuvos-auth-db`)** | `01758162-2b17-4132-991d-69880ffc01bf` | 16 tables live | `admin_totp`: 0 rows (`secret_enc TEXT NOT NULL`, no default, no `pending_secret_enc`); `ai_usage_budget`: 2 rows (no `last_accepted_nonce`); 9 users (`admin_users=0`, `oauth_users_with_pw=1`), 24 active sessions |

### Already-Configured Live Worker Secrets (13 — Leave Untouched!)
`AUDIT_HMAC_SECRET`, `CSRF_SECRET`, `DATA_ENCRYPTION_KEY`, `FISH_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OWNER_VOICE_ALLOWLIST`, `PASSWORD_PEPPER`, `REQUIRE_ADMIN_2FA`, `SIGNED_URL_SECRET`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_SITE_KEY`.

*(Note: `ADMIN_EMAILS` is NOT currently set as a secret, and `users.role='admin'` currently has `0` rows.)*

---

## Auto-Deploy & Compatibility Summary

- Merging this PR to `main` does **NOT** auto-deploy Cloudflare Worker (`nuvos-voice-api`) or Cloudflare Pages (`olirm`). Both are deployed manually after approval.
- Merging to `main` **DOES** auto-rebuild GitHub Pages (`main:/docs`).
- **Deploy order for this PR:**
  1. **Back up production D1** (`nuvos-auth-db`).
  2. **Deploy Worker FIRST** (`nuvos-voice-api`). The Worker changes are backward-compatible with the currently live Pages frontend (`77603b6e`, `app.js?v=45`), run additive `ALTER TABLE` migrations automatically (`admin_totp.pending_secret_enc`, `ai_usage_budget.last_accepted_nonce`), keep existing `admin_totp` enrollments and `XXXX-XXXX` recovery codes working, and expose `user.is_admin` + `/api/admin/2fa/recovery-codes/regenerate`.
  3. **Deploy Cloudflare Pages SECOND** (top-level `docs/` files only, excluding `docs/resources/` — serves `app.js?v=46`, `olirm-shell-v50`, and the in-app Admin 2FA UI alongside PR #34's UI).

---

## Step 1 — Confirm Pre-Release Checks & Back Up Production D1

1. Confirm all GitHub Actions checks on the PR are green (`Node Worker Security Tests`, `Python Security Tests (Linux)`, `Python & PowerShell Injection Tests (Windows)`).
2. Confirm current live IDs still match the table above before deploying:
   ```powershell
   Set-Location C:\Users\Admin\Desktop\Olirm\cloudflare-worker
   npx wrangler deployments list
   npx wrangler pages deployment list --project-name=olirm
   ```
3. Back up production D1 and record the Time Travel bookmark (see [`runbooks/D1_BACKUP_RESTORE.md`](./D1_BACKUP_RESTORE.md)):
   ```powershell
   New-Item -ItemType Directory -Force -Path ..\backups | Out-Null
   $ts = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss")
   $outSql = "..\backups\nuvos-auth-db-$ts.sql"
   npx wrangler d1 time-travel info nuvos-auth-db
   npx wrangler d1 export nuvos-auth-db --remote --output="$outSql"
   Get-FileHash -Algorithm SHA256 "$outSql"
   ```
   *(Optional: encrypt with `scripts/d1_backup_restore.py backup-encrypted-sql` and delete the plaintext `.sql`.)*

---

## Step 2 — Optional New Quota / Admin Vars (Do NOT Touch Existing 13 Secrets)

All existing 13 secrets remain untouched. Only add **new** optional configuration if you want to override defaults:

- `GEMINI_DAILY_GLOBAL_LIMIT` (default `500` requests/day; legacy `GEMINI_DAILY_GLOBAL_REQUEST_LIMIT` is also honored)
- `GEMINI_DAILY_PER_IP_LIMIT` (default `120` requests/day per IP across all accounts/guests)
- `GEMINI_DAILY_SPEND_CAP_USD` (default `5`)
- `GEMINI_MONTHLY_SPEND_CAP_USD` (default `50`)
- `ADMIN_EMAILS` (only if you want email-based admin access instead of `users.role='admin'` — only verified emails)

---

## Step 3 — Merge PR (After Approval) & Deploy Worker First

1. Merge the PR on GitHub (do not force-push).
2. Pull `main` locally and deploy the Worker:
   ```powershell
   Set-Location C:\Users\Admin\Desktop\Olirm
   git pull origin main
   Set-Location C:\Users\Admin\Desktop\Olirm\cloudflare-worker
   npx wrangler deploy
   ```
3. Record the **new** Worker Version ID printed by Wrangler.
4. Smoke-test the Worker:
   - `GET https://olirm.pages.dev/health` → `200` `{"status":"ok","service":"olirm-voice-api","auth":true}`
   - `GET https://olirm.pages.dev/api/auth/providers` → `200` with `google.enabled: true` and `turnstile.enabled: true`
   - Confirm additive D1 columns exist (read-only):
     ```powershell
     npx wrangler d1 execute nuvos-auth-db --remote --command "PRAGMA table_info(admin_totp); PRAGMA table_info(ai_usage_budget);"
     ```

---

## Step 4 — Deploy Cloudflare Pages Frontend Second

Because `docs/resources/` is ~2.5 GB (exceeds Cloudflare Pages' 25 MiB per-file limit), deploy **only** the top-level files of `docs/` (excluding `docs/resources/`). `_worker.js` proxies `/resources/*` to GitHub Pages.

Verify after Pages deploy:
- `https://olirm.pages.dev/` → `200` (contains `home-gate.js?v=1`)
- `https://olirm.pages.dev/app` → `200` (contains `app.js?v=46` and `admin2faSection`)
- `https://olirm.pages.dev/sw.js` → `200` (`olirm-shell-v50`)
- `https://olirm.pages.dev/health` → `200` (proves `API` service binding survived)

---

## Step 5 — Post-Deploy Verification (Two Accounts + Admin 2FA + Google Billing Cap)

1. **Account A (Google Sign-In / Owner):** Open `https://olirm.pages.dev/app`, sign in with Google, confirm no `Google Sign-In failed` error, reload, confirm session persists via `HttpOnly` cookie, test voice/Paper AI, and check `Account` drawer.
2. **Account B (Standard/Test User):** Open an incognito window, test login/signup, verify Account B cannot access Account A's chats/memories/owner voice or `/api/admin/*` (`403`).
3. **Admin 2FA Flow (if using an admin account):** Confirm `Account → Admin Security (2FA)` shows status, start setup, confirm with a 6-digit authenticator code, save the 8 `XXXXX-XXXXX` recovery codes safely, test opening a second session and verifying with a TOTP/recovery code, and confirm abandoned rotation does NOT disable active 2FA.
4. **One-Time OAuth Password Cleanup (optional, after backup):** Read-only check showed `oauth_users_with_pw = 1`. After confirming Google login works:
   ```sql
   -- Inspect first (read-only):
   SELECT id, email, provider FROM users WHERE provider IN ('google', 'apple') AND password_hash IS NOT NULL AND password_hash <> '';
   -- Clear only after verifying:
   UPDATE users SET password_hash = NULL, password_salt = NULL WHERE provider IN ('google', 'apple') AND password_hash IS NOT NULL AND password_hash <> '';
   ```
5. **Google Cloud Spending Cap (External):**
   - Open Google Cloud Console → *Billing → Budgets & alerts* to set monthly budget alerts (50%, 80%, 100%).
   - Open *APIs & Services → Enabled APIs → Generative Language API → Quotas & System Limits* to cap daily/per-minute requests as a hard provider-side backstop.

---

## Step 6 — Corrected Rollback Steps

Use the exact verified pre-deploy IDs below if anything regresses (do **NOT** touch any Worker secret):

### 1. Roll Back Cloudflare Worker (`nuvos-voice-api`)
```powershell
Set-Location C:\Users\Admin\Desktop\Olirm\cloudflare-worker

# Roll back to current known-good live Worker (fb24721):
npx wrangler rollback 253de03f-6c61-41b2-a2f8-764f93cbe20c

# Only if fb24721 itself is the issue, roll back one step further (PR #33 c388197):
# npx wrangler rollback f41fc8cc-dc06-4049-a7ae-6d89943519ea
```
> **WARNING:** Do **NOT** roll back to `97a2a136-f437-4ebf-b7c7-c8809f467d6a` (PR #32), because it has the broken `safeFetch` `redirect: "error"` bug that breaks Google OAuth and outbound HTTPS on Cloudflare Workers.

### 2. Roll Back Cloudflare Pages (`olirm`)
In Cloudflare Dashboard → **Workers & Pages → `olirm` → Deployments**, find deployment **`77603b6e-6949-4f78-a6fd-ac10872f4a01`** (`3320621` / PR #34), click **⋯ → Rollback to this deployment**.
*(Earlier fallback if needed: `b618ab50-d5c6-4112-aac4-eee4b6588048` from PR #32 `1ff2499`.)*

### 3. D1 Database Rollback
- **No D1 rollback is required** when rolling back the Worker alone: both schema changes (`admin_totp.pending_secret_enc` and `ai_usage_budget.last_accepted_nonce`) are purely additive with safe defaults/NULL and are ignored by `fb24721`.
- If data itself was corrupted, restore via D1 Time Travel using the pre-deploy timestamp recorded in Step 1:
  ```powershell
  npx wrangler d1 time-travel restore nuvos-auth-db --timestamp="<ISO8601_UTC_FROM_STEP_1>"
  ```

### 4. Secrets
- **Never** roll back or re-enter `PASSWORD_PEPPER`, `DATA_ENCRYPTION_KEY`, or `CSRF_SECRET` during a code rollback.
