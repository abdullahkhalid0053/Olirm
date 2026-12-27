# Olirm PR #31 Release Checklist

This checklist covers safely releasing PR #31 (`security/combine-live-and-pr25`) to production (`https://olirm.pages.dev` and Worker `nuvos-voice-api`).

## Auto-Deploy & Frontend/Worker Compatibility Findings

- **Cloudflare Pages (`olirm`):** `Git Provider: No`. Merging PR #31 to `main` does **NOT** auto-deploy `https://olirm.pages.dev/`. You must deploy Pages manually via Wrangler (top-level `docs/` files only, excluding `docs/resources/`).
- **GitHub Pages (`https://abdullahkhalid0053.github.io/Olirm/`):** Configured with `source: main /docs`. Merging PR #31 to `main` **DOES** auto-rebuild GitHub Pages (~3.5–4.5 min because of `docs/resources/`).
- **Can the new frontend run against the currently live Worker (`f388181e`)?**
  - **Yes.** The new frontend uses `credentials: "include"` cookies, sends `X-CSRF-Token` from the `olirm_csrf` cookie, treats both `#auth_ok=1` and legacy `#auth_token=...` as triggers to hydrate via `GET /api/auth/me` (never storing tokens in `localStorage`), and gracefully hides `/api/admin/2fa/*` if the old Worker returns `404`.
- **Can the OLD frontend (`490c98e9`) run against the new Worker?**
  - **No.** The old frontend expects `data.token` in `/api/auth/login` JSON and `#auth_token=` in OAuth redirects, which the new Worker removes for browser clients.
- **Required deploy order:** **Deploy Cloudflare Pages FIRST, then configure `CSRF_SECRET` & secrets, then deploy the Worker.**

---

## Step 1 — Capture Rollback IDs & Back Up Production D1

From `cloudflare-worker/`:
```powershell
# 1) Record current live Worker version ID (rollback target)
npx wrangler deployments list

# 2) Record current live Cloudflare Pages deployment ID (rollback target)
npx wrangler pages deployment list --project-name=olirm

# 3) Save D1 Time Travel bookmark and export full SQL backup (see runbooks/D1_BACKUP_RESTORE.md)
New-Item -ItemType Directory -Force -Path ..\backups | Out-Null
$ts = (Get-Date).ToUniversalTime().ToString("yyyyMMdd-HHmmss")
npx wrangler d1 time-travel info nuvos-auth-db
npx wrangler d1 export nuvos-auth-db --remote --output="..\backups\nuvos-auth-db-$ts.sql"
Get-FileHash -Algorithm SHA256 "..\backups\nuvos-auth-db-$ts.sql"
```

---

## Step 2 — Merge PR #31 to `main`

1. Confirm all GitHub Actions checks on PR #31 are green (`Node Worker Security Tests`, `Python Security Tests (Linux)`, `Python & PowerShell Injection Tests (Windows)`).
2. Merge PR #31 via GitHub UI (do not force-push).
3. Wait for GitHub Pages to finish rebuilding `main:/docs` (~4 minutes) so `/resources/*` stays aligned.

---

## Step 3 — Deploy Cloudflare Pages Frontend FIRST

Because `docs/resources/` is ~2.5 GB (exceeds Cloudflare Pages' 25 MiB per-file limit), deploy **only** the top-level files of `docs/` (including `_worker.js`, `home-gate.js`, `index.html`, `voice-app.html`, `app.js`, `sw.js`, icons, CSS) to Cloudflare Pages — `_worker.js` proxies `/resources/*` to GitHub Pages.

Verify after Pages deploy:
- `https://olirm.pages.dev/` loads cleanly (`200`, contains `home-gate.js?v=1`).
- `https://olirm.pages.dev/app` loads cleanly (`200`, contains `app.js?v=45`).
- `https://olirm.pages.dev/health` returns `200` (proves `API` service binding survived).

---

## Step 4 — Set Required Worker Secrets (**`CSRF_SECRET` FIRST**)

From `cloudflare-worker/`:

### Mandatory (MUST be set BEFORE deploying the new Worker)
```powershell
# Generate a strong random secret locally (do not commit or paste in chat), then pipe or paste into Wrangler:
npx wrangler secret put CSRF_SECRET
```
> **CRITICAL:** `getCsrfSecret(env)` is fail-closed. Deploying the new Worker without `CSRF_SECRET` (or `PASSWORD_PEPPER`) causes HTTP `503` on cookie-authenticated POST requests and prevents TOTP secret encryption.

### Strongly Recommended Secrets / Env Vars
```powershell
npx wrangler secret put DATA_ENCRYPTION_KEY      # AES-256-GCM encryption for chats/memories/TOTP secrets
npx wrangler secret put ADMIN_EMAILS             # Comma-separated verified admin emails (never put unverified accounts)
npx wrangler secret put AUDIT_HMAC_SECRET        # Tamper-evident audit log HMAC chain
npx wrangler secret put SIGNED_URL_SECRET        # Expiring signed PDF URLs
npx wrangler secret put PASSWORD_PEPPER          # Optional (handleLogin auto-upgrades legacy unpeppered hashes)
```

### Optional Feature & Quota Secrets
- `TURNSTILE_SITE_KEY` & `TURNSTILE_SECRET_KEY` (Cloudflare Turnstile bot protection)
- `RESEND_API_KEY` & `EMAIL_FROM` (verification/reset emails via Resend)
- `REQUIRE_EMAIL_VERIFICATION` (`true` only after Resend is configured and tested)
- `ADMIN_GATEWAY_SECRET` (`X-Olirm-Admin-Gate` header for admin API access)
- `SECURITY_ALERT_WEBHOOK_URL` (HTTPS webhook for warning/high security events)
- `GEMINI_DAILY_GLOBAL_LIMIT` (default `500` requests/day globally)
- `GEMINI_DAILY_PER_IP_LIMIT` (default `120` requests/day per IP)
- `GEMINI_DAILY_SPEND_CAP_USD` (default `5`)
- `GEMINI_MONTHLY_SPEND_CAP_USD` (default `50`)
- **`REQUIRE_ADMIN_2FA`:** Do **NOT** set to `true` yet! Enroll and verify your authenticator app FIRST in Step 7, then optionally enable `REQUIRE_ADMIN_2FA=true`.

Existing live secrets to leave untouched: `FISH_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OWNER_VOICE_ALLOWLIST`.

---

## Step 5 — Deploy Cloudflare Worker

From `cloudflare-worker/`:
```powershell
npx wrangler deploy
```

Smoke check:
```powershell
Invoke-WebRequest -Uri "https://olirm.pages.dev/health" -UseBasicParsing | Select-Object StatusCode, Content
Invoke-WebRequest -Uri "https://olirm.pages.dev/api/auth/providers" -UseBasicParsing | Select-Object StatusCode, Content
```

---

## Step 6 — One-Time Session & OAuth Password Cleanup (Production D1)

Run **only after** Step 1 backup is verified and Step 5 Worker is deployed. Preview rows first with read-only `SELECT`s:

```powershell
# 1) Preview OAuth accounts that still carry legacy password hashes (expect 0 or small list)
npx wrangler d1 execute nuvos-auth-db --remote --command "SELECT id, provider, email_verified, (password_hash IS NOT NULL) AS has_pw FROM users WHERE provider IN ('google', 'apple') AND (password_hash IS NOT NULL OR password_salt IS NOT NULL);"

# 2) Preview counts to be purged
npx wrangler d1 execute nuvos-auth-db --remote --command "SELECT 'sessions' AS tbl, COUNT(*) AS cnt FROM sessions UNION ALL SELECT 'password_reset_tokens', COUNT(*) FROM password_reset_tokens UNION ALL SELECT 'oauth_states', COUNT(*) FROM oauth_states;"

# 3) Execute one-time cleanup (forces all users to re-login with new HttpOnly SameSite=Lax cookies & removes legacy passwords from OAuth accounts)
npx wrangler d1 execute nuvos-auth-db --remote --command "UPDATE users SET password_hash = NULL, password_salt = NULL, updated_at = (strftime('%s','now') * 1000) WHERE provider IN ('google', 'apple') AND (password_hash IS NOT NULL OR password_salt IS NOT NULL); DELETE FROM sessions; DELETE FROM password_reset_tokens; DELETE FROM oauth_states;"
```

---

## Step 7 — Live Verification With Two Accounts (Account A + Account B)

1. **Account A (owner/admin):**
   - Sign in via Google OAuth on `https://olirm.pages.dev/app`.
   - Confirm browser cookies: `olirm_session` is `HttpOnly; Secure; SameSite=Lax`; `olirm_csrf` is `Secure; SameSite=Lax`; `localStorage` does **not** store any session token (`nuvos_auth_token` absent).
   - Confirm returning to `https://olirm.pages.dev/` auto-redirects straight to `/app`.
   - Confirm `← Home` / `← Back to Olirm` lands on `/` with `?home=1` stripped and stays there.
   - Start a short voice chat & save a turn.
2. **Account B (regular non-admin user, separate incognito/browser profile):**
   - Sign in with a separate password or Google account.
   - Confirm Account B **cannot** see Account A's chats, memories, or devices.
   - Confirm `GET /api/admin/summary` and `GET /api/admin/2fa/status` return `403` for Account B.
   - Confirm Account B **cannot** use owner-locked `FishEGirl` voice (`Coming soon`).
   - Confirm a state-changing POST without `X-CSRF-Token` fails with `403`.
   - Confirm logging out of Account A/B clears cookies and returning to `/` redirects straight to `/app` (Login screen).
3. **Admin 2FA Enrollment (Account A):**
   - Open Account drawer → **Admin Security (2FA)** → click **Set Up Authenticator App (2FA)**.
   - Add the Setup Key (or `otpauth://` URI) to Google Authenticator / Authy / 1Password.
   - Enter the 6-digit code and click **Confirm & Enable 2FA**.
   - **Save all 8 one-time recovery codes offline** immediately.
   - Confirm the current session stays verified (zero lockout).
   - Test signing out and signing back in: verify `GET /api/admin/summary` returns `403 mfa_required` until you verify with a 6-digit code (or one recovery code).
   - Optionally set `REQUIRE_ADMIN_2FA=true` after confirming everything works.

---

## Step 8 — Set Hard Gemini Quota & Spending Alerts in Google Cloud

> **Important:** Google Cloud Billing **Budget Alerts** only send email notifications — they do **NOT** automatically stop API charges. To hard-cap usage on Google's side, set **API Quotas** as well.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select the project that owns your `GEMINI_API_KEY`.
2. **Hard Quota Caps (actually blocks excess calls):**
   - Go to **APIs & Services → Enabled APIs & Services → Generative Language API → Quotas & System Limits**.
   - Lower the **Requests per day (RPD)**, **Requests per minute (RPM)**, and **Tokens per minute (TPM)** quotas to safe values matching your expected traffic (for example, `500`–`1,000` RPD for early testing).
3. **Spending Alerts:**
   - Go to **Billing → Budgets & alerts → Create Budget**.
   - Scope it to your Olirm project and set a monthly amount (e.g., `$10` or `$25`) with alert thresholds at **50%, 80%, and 100%**.
4. **API Key Restriction:**
   - Go to **APIs & Services → Credentials**, open the Gemini API key, and restrict **API restrictions** strictly to **Generative Language API** only.

---

## Step 9 — Rollback Procedure

- **Worker rollback (instant):**
  ```powershell
  cd cloudflare-worker
  npx wrangler rollback <PREVIOUS_VERSION_ID_FROM_STEP_1>
  ```
  All new schema additions (`admin_totp`, `ai_usage_budget`, `sessions.mfa_verified_at`) are additive and do not break older Worker versions.
- **Cloudflare Pages rollback (instant):**
  Open Cloudflare Dashboard → **Workers & Pages → olirm → Deployments** → select previous deployment (e.g., `490c98e9`) → **Rollback to this deployment**.
- **D1 rollback (only if data corruption occurred):**
  Use the Time Travel bookmark or SQL export saved in Step 1 — see `runbooks/D1_BACKUP_RESTORE.md`.
- **Important note on secrets:** If you added `PASSWORD_PEPPER`, do **not** delete it after users log in and get rehashed unless you want them to reset passwords.
