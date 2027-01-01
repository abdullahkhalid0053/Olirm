import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const workerPath = path.resolve("cloudflare-worker/worker.js");
const src = fs.readFileSync(workerPath, "utf8");

// Load worker source in an isolated VM context (strip export default for eval inspection)
const stripped = src.replace(/export\s+default\s*(\{[\s\S]*\})\s*;?\s*$/, "globalThis.__workerDefault = $1;");
const ctx = vm.createContext({
  URL,
  URLSearchParams,
  Headers,
  Response,
  Request,
  TextEncoder,
  TextDecoder,
  Map,
  Set,
  Math,
  Date,
  Number,
  String,
  Boolean,
  Array,
  Object,
  JSON,
  Error,
  RegExp,
  Promise,
  console,
  crypto: globalThis.crypto,
  btoa: globalThis.btoa,
  atob: globalThis.atob,
  fetch: async () => {
    throw new Error("Unexpected network fetch");
  },
  AbortSignal: globalThis.AbortSignal,
});

vm.runInContext(
  stripped +
    "\nglobalThis.__resetSecuritySchemaState = () => { securitySchemaReady = false; securitySchemaPromise = null; };" +
    "\nglobalThis.__getSecuritySchemaState = () => ({ ready: securitySchemaReady, inFlight: Boolean(securitySchemaPromise) });" +
    "\nglobalThis.__exports = { SESSION_TTL_MS, SESSION_COOKIE_MAX_AGE_SEC, UNIFORM_LOGIN_ERROR, resolveReturnUrl, enforceRateLimit, upsertOAuthUser, deriveSessionCsrfToken, verifyCsrfAndOrigin, createSession, isAdminUser, publicUserShape, handleSignup, handleLogin, handleVerifyEmail, handleAuthProviders, wantsBearerTokenResponse, computeLockoutDurationMs, resolveCookieSameSite, buildSessionCookieHeaders, hashPassword, handleChatList, handleChatMessages, handleChatDelete, handleChatSaveTurn, handleUpdatePreferences, handleMemoryList, inspectRequestWaf, validateOutboundUrl, safeFetch, encryptField, decryptField, createSignedResourceUrl, verifySignedResourceUrl, handleListSessions, handleRevokeSession, recordSecurityEvent, verifyAuditLogChain, withSingleflight, requireAdmin, generateTotpSecret, generateTotpCode, verifyTotpCode, hashRecoveryCode, encryptTotpSecret, ensureSecuritySchema, handleAdmin2faStatus, handleAdmin2faSetup, handleAdmin2faEnable, handleAdmin2faVerify, handleAdmin2faRegenerateCodes, handleAdmin2faDisable, reserveAiBudgetSlot, enforceGeminiSpendAndQuota, handleAdminSummary, getGeminiBudgetSnapshot, detectUserLanguageScript, looksLikeRomanUrdu, buildLanguageDirective, buildPublicPrompt, lookupLiveInfo, handlePaperAiAsk, normalizeUsername, handleUpdateProfile, handleResendVerificationAuth, handleExportAccountData, handleDeleteAccount, handleChangePassword };",
  ctx,
  { filename: "worker.js" }
);

const {
  SESSION_TTL_MS,
  SESSION_COOKIE_MAX_AGE_SEC,
  UNIFORM_LOGIN_ERROR,
  resolveReturnUrl,
  enforceRateLimit,
  upsertOAuthUser,
  deriveSessionCsrfToken,
  verifyCsrfAndOrigin,
  createSession,
  isAdminUser,
  publicUserShape,
  handleSignup,
  handleLogin,
  handleVerifyEmail,
  handleAuthProviders,
  wantsBearerTokenResponse,
  computeLockoutDurationMs,
  resolveCookieSameSite,
  buildSessionCookieHeaders,
  hashPassword,
  handleChatList,
  handleChatMessages,
  handleChatDelete,
  handleChatSaveTurn,
  handleUpdatePreferences,
  handleMemoryList,
  inspectRequestWaf,
  validateOutboundUrl,
  safeFetch,
  encryptField,
  decryptField,
  createSignedResourceUrl,
  verifySignedResourceUrl,
  handleListSessions,
  handleRevokeSession,
  recordSecurityEvent,
  verifyAuditLogChain,
  withSingleflight,
  requireAdmin,
  generateTotpSecret,
  generateTotpCode,
  verifyTotpCode,
  hashRecoveryCode,
  encryptTotpSecret,
  ensureSecuritySchema,
  handleAdmin2faStatus,
  handleAdmin2faSetup,
  handleAdmin2faEnable,
  handleAdmin2faVerify,
  handleAdmin2faRegenerateCodes,
  handleAdmin2faDisable,
  reserveAiBudgetSlot,
  enforceGeminiSpendAndQuota,
  handleAdminSummary,
  getGeminiBudgetSnapshot,
  detectUserLanguageScript,
  looksLikeRomanUrdu,
  buildLanguageDirective,
  buildPublicPrompt,
  lookupLiveInfo,
  handlePaperAiAsk,
  normalizeUsername,
  handleUpdateProfile,
  handleResendVerificationAuth,
  handleExportAccountData,
  handleDeleteAccount,
  handleChangePassword,
} = ctx.__exports;
const workerDefault = ctx.__workerDefault;

// M8: 30-day session cap and no sliding renewal in requireAuth
assert.equal(SESSION_TTL_MS, 30 * 24 * 60 * 60 * 1000, "SESSION_TTL_MS must be 30 days");
assert.equal(SESSION_COOKIE_MAX_AGE_SEC, 30 * 24 * 60 * 60, "SESSION_COOKIE_MAX_AGE_SEC must be 30 days");
assert.ok(!src.includes("UPDATE sessions SET expires_at"), "Sliding session renewal must be removed");

// L1: resolveReturnUrl honors ALLOWED_RETURN_PREFIXES
assert.equal(resolveReturnUrl("https://olirm.pages.dev/"), "https://olirm.pages.dev/");
assert.equal(resolveReturnUrl("https://olirm.pages.dev/app"), "https://olirm.pages.dev/app");
assert.equal(
  resolveReturnUrl("https://abdullahkhalid0053.github.io/ZYVU/"),
  "https://abdullahkhalid0053.github.io/ZYVU/"
);
assert.equal(resolveReturnUrl("https://evil.example/steal"), "https://olirm.pages.dev/");
assert.equal(resolveReturnUrl("http://zyvu.pages.dev/"), "https://olirm.pages.dev/");
assert.equal(resolveReturnUrl("https://olirm.pages.dev.evil.com/"), "https://olirm.pages.dev/");

// L2: enforceRateLimit fails closed on auth/admin buckets when D1 throws
const brokenEnv = {
  DB: {
    prepare() {
      throw new Error("D1 unavailable");
    },
  },
};
const rlLogin = await enforceRateLimit(brokenEnv, "rl:login:abc", 10, 60000);
assert.equal(rlLogin.allowed, false, "Auth rate limit must fail closed on D1 error");
const rlAdmin = await enforceRateLimit(brokenEnv, "rl:admin:u1", 10, 60000);
assert.equal(rlAdmin.allowed, false, "Admin rate limit must fail closed on D1 error");

// M7: upsertOAuthUser must NOT auto-link existing email account when emailVerified=false
const users = [
  {
    id: "existing-user-1",
    login_id: "victim@example.com",
    email: "victim@example.com",
    full_name: "Victim",
    provider: "password",
    provider_sub: null,
  },
];
let updateCount = 0;
const mockDb = {
  prepare(sql) {
    return {
      bind(...params) {
        return {
          async first() {
            if (sql.includes("WHERE provider = ? AND provider_sub = ?")) {
              return users.find((u) => u.provider === params[0] && u.provider_sub === params[1]) || null;
            }
            if (sql.includes("WHERE login_id = ?")) {
              return users.find((u) => u.login_id === params[0]) || null;
            }
            if (sql.includes("WHERE id = ?")) {
              return users.find((u) => u.id === params[0]) || null;
            }
            return null;
          },
          async run() {
            if (sql.startsWith("UPDATE users SET")) {
              updateCount += 1;
              const targetId = params[params.length - 1];
              const u = users.find((x) => x.id === targetId);
              if (u) {
                u.provider = params[0];
                u.provider_sub = params[1];
                u.email_verified = params[4];
              }
            }
            if (sql.startsWith("INSERT INTO users")) {
              users.push({
                id: params[0],
                login_id: params[1],
                email: params[2],
                full_name: params[3],
                provider: params[4],
                provider_sub: params[5],
                email_verified: params[6],
              });
            }
            return { meta: { changes: 1 } };
          },
        };
      },
    };
  },
};

const unverifiedUser = await upsertOAuthUser(
  { DB: mockDb },
  {
    provider: "apple",
    sub: "apple-sub-1",
    email: "victim@example.com",
    fullName: "Attacker",
    emailVerified: false,
  }
);
assert.notEqual(unverifiedUser.id, "existing-user-1", "Unverified OAuth email must not hijack existing account");
assert.equal(updateCount, 0, "Existing password account must not be overwritten");

const verifiedUser = await upsertOAuthUser(
  { DB: mockDb },
  {
    provider: "apple",
    sub: "apple-sub-2",
    email: "victim@example.com",
    fullName: "Victim",
    emailVerified: true,
  }
);
assert.equal(verifiedUser.id, "existing-user-1", "Verified OAuth email should link existing account");
assert.equal(updateCount, 1);

// Ensure upsertOAuthUser initializes D1 security schema before querying/inserting email_verified columns
// and upgrades email_verified for returning verified OAuth users
const upsertBody = src.slice(src.indexOf("async function upsertOAuthUser"), src.indexOf("function handleAuthProviders"));
assert.ok(upsertBody.includes("await ensureSecuritySchema(env);"), "upsertOAuthUser must call ensureSecuritySchema before users/email_verification_tokens queries");
let upgradedReturning = false;
const returningDb = {
  prepare(sql) {
    return {
      bind(...params) {
        return {
          async first() {
            if (sql.includes("WHERE provider = ? AND provider_sub = ?")) {
              return { id: "ret-1", login_id: "ret@example.com", email: "ret@example.com", full_name: "Ret", provider: "google", provider_sub: "g-ret", role: "user", email_verified: 0 };
            }
            return null;
          },
          async run() {
            if (sql.startsWith("UPDATE users SET email_verified = 1")) upgradedReturning = true;
            return { meta: { changes: 1 } };
          },
        };
      },
    };
  },
};
const retUser = await upsertOAuthUser({ DB: returningDb }, { provider: "google", sub: "g-ret", email: "ret@example.com", fullName: "Ret", emailVerified: true });
assert.equal(upgradedReturning, true, "Returning verified OAuth user must upgrade email_verified to 1");
assert.equal(retUser.email_verified, true, "Returned user shape must reflect email_verified=true");

// H1: OAuth linking clears prior password credentials and revokes sessions/reset tokens
assert.ok(
  src.includes("password_hash = NULL, password_salt = NULL"),
  "OAuth linking must clear existing password hash and salt to prevent pre-hijacking"
);
assert.ok(
  src.includes("user.provider === \"password\" && user.password_hash && user.password_salt"),
  "handleLogin must restrict password auth to provider === 'password'"
);

// H2: Wrangler disables workers.dev & preview URLs
const wranglerSrc = fs.readFileSync(path.resolve("cloudflare-worker/wrangler.jsonc"), "utf8");
assert.ok(wranglerSrc.includes('"workers_dev": false'), "workers_dev must be disabled");
assert.ok(wranglerSrc.includes('"preview_urls": false'), "preview_urls must be disabled");

// H3: Session-bound HMAC CSRF rejects cookie-tossed tokens and accepts bound tokens
const csrfEnv = { CSRF_SECRET: "test-csrf-secret-value-123" };
const sessA = "session-token-alice-xyz";
const boundCsrfA = await deriveSessionCsrfToken(sessA, csrfEnv);
const badCsrfReq = new Request("https://olirm.pages.dev/api/user/preferences", {
  method: "POST",
  headers: {
    Origin: "https://olirm.pages.dev",
    Cookie: `olirm_session=${sessA}; olirm_csrf=forged-random-token`,
    "X-CSRF-Token": "forged-random-token",
  },
});
const badCheck = await verifyCsrfAndOrigin(badCsrfReq, new URL(badCsrfReq.url), csrfEnv);
assert.equal(badCheck.ok, false, "Forged cookie-tossed CSRF token must be rejected");

const goodCsrfReq = new Request("https://olirm.pages.dev/api/user/preferences", {
  method: "POST",
  headers: {
    Origin: "https://olirm.pages.dev",
    Cookie: `olirm_session=${sessA}; olirm_csrf=${boundCsrfA}`,
    "X-CSRF-Token": boundCsrfA,
  },
});
const goodCheck = await verifyCsrfAndOrigin(goodCsrfReq, new URL(goodCsrfReq.url), csrfEnv);
assert.equal(goodCheck.ok, true, "Session-bound HMAC CSRF token must be accepted");

// H4: Two-account cross-user IDOR isolation test (User A vs User B)
const dbState = {
  users: [
    { id: "user-a", login_id: "alice@example.com", email: "alice@example.com", full_name: "Alice", provider: "password", role: "user" },
    { id: "user-b", login_id: "bob@example.com", email: "bob@example.com", full_name: "Bob", provider: "password", role: "user" },
  ],
  sessions: [],
  conversations: [
    { id: "conv-a-1", user_id: "user-a", title: "Alice Private Chat", created_at: 1000, updated_at: 1000 },
  ],
  messages: [
    { id: "msg-a-1", conversation_id: "conv-a-1", user_id: "user-a", role: "user", content: "Alice secret note", created_at: 1000 },
  ],
  preferences: [
    { user_id: "user-a", design_theme: "aurora", voice_style: "Zephyr", call_mode: "tutor", updated_at: 1000 },
  ],
  memories: [
    { id: "mem-a-1", user_id: "user-a", category: "personal", fact_key: "secret", fact_text: "Alice likes tea", updated_at: 1000 },
  ],
};
const idorDb = {
  prepare(sql) {
    return {
      bind(...params) {
        return {
          async first() {
            if (sql.includes("INSERT INTO rate_limits")) {
              return { hit_count: 1, window_start: params[1], blocked_until: null };
            }
            if (sql.includes("FROM sessions s INNER JOIN users u")) {
              const s = dbState.sessions.find((x) => x.token_hash === params[0] && x.expires_at > params[1]);
              if (!s) return null;
              const u = dbState.users.find((x) => x.id === s.user_id);
              return u ? { ...u, token_hash: s.token_hash, expires_at: s.expires_at } : null;
            }
            if (sql.includes("FROM chat_conversations WHERE id = ? AND user_id = ?")) {
              return dbState.conversations.find((c) => c.id === params[0] && c.user_id === params[1]) || null;
            }
            if (sql.includes("FROM user_preferences WHERE user_id = ?")) {
              return dbState.preferences.find((p) => p.user_id === params[0]) || null;
            }
            if (sql.includes("MAX(created_at)")) {
              const own = dbState.conversations.filter((c) => c.user_id === params[0]);
              return { max_ts: own.length ? Math.max(...own.map((c) => c.created_at)) : 0 };
            }
            return null;
          },
          async all() {
            if (sql.includes("FROM chat_conversations c")) {
              const uid = params[2];
              return { results: dbState.conversations.filter((c) => c.user_id === uid) };
            }
            if (sql.includes("FROM chat_messages WHERE conversation_id = ? AND user_id = ?")) {
              return { results: dbState.messages.filter((m) => m.conversation_id === params[0] && m.user_id === params[1]) };
            }
            if (sql.includes("FROM user_memories WHERE user_id = ?")) {
              return { results: dbState.memories.filter((m) => m.user_id === params[0]) };
            }
            return { results: [] };
          },
          async run() {
            if (sql.startsWith("INSERT INTO sessions")) {
              dbState.sessions.push({ token_hash: params[0], user_id: params[1], created_at: params[2], expires_at: params[3] });
            } else if (sql.startsWith("DELETE FROM chat_conversations WHERE id = ? AND user_id = ?")) {
              dbState.conversations = dbState.conversations.filter((c) => !(c.id === params[0] && c.user_id === params[1]));
            } else if (sql.startsWith("DELETE FROM chat_messages WHERE conversation_id = ? AND user_id = ?")) {
              dbState.messages = dbState.messages.filter((m) => !(m.conversation_id === params[0] && m.user_id === params[1]));
            } else if (sql.startsWith("INSERT INTO chat_conversations")) {
              dbState.conversations.push({ id: params[0], user_id: params[1], title: params[2], created_at: params[3], updated_at: params[4] });
            } else if (sql.startsWith("INSERT INTO chat_messages")) {
              dbState.messages.push({ id: params[0], conversation_id: params[1], user_id: params[2], content: params[3], created_at: params[4] });
            } else if (sql.startsWith("INSERT INTO user_preferences")) {
              const existing = dbState.preferences.find((p) => p.user_id === params[0]);
              if (existing) {
                existing.design_theme = params[1]; existing.voice_style = params[2]; existing.call_mode = params[3]; existing.updated_at = params[4];
              } else {
                dbState.preferences.push({ user_id: params[0], design_theme: params[1], voice_style: params[2], call_mode: params[3], updated_at: params[4] });
              }
            }
            return { meta: { changes: 1 } };
          },
        };
      },
    };
  },
};

const idorEnv = { DB: idorDb, CSRF_SECRET: "test-csrf-secret-value-123" };
const bobToken = await createSession(idorEnv, "user-b");
const bobHdrs = { Authorization: "Bearer " + bobToken, "Content-Type": "application/json" };

// Bob lists chats -> must NOT see Alice's chat
const listResp = await handleChatList(new Request("https://olirm.pages.dev/api/chats", { headers: bobHdrs }), idorEnv, new URL("https://olirm.pages.dev/api/chats"));
const listJson = await listResp.json();
assert.equal(listJson.conversations.length, 0, "Bob must not see Alice's conversations");

// Bob tries to read Alice's chat messages -> must return 404
const readResp = await handleChatMessages(
  new Request("https://olirm.pages.dev/api/chats/messages?conversation_id=conv-a-1", { headers: bobHdrs }),
  idorEnv,
  new URL("https://olirm.pages.dev/api/chats/messages?conversation_id=conv-a-1")
);
assert.equal(readResp.status, 404, "Bob must get 404 when reading Alice's conversation");

// Bob tries to delete Alice's chat -> must return 404 & leave Alice's chat intact
const delResp = await handleChatDelete(
  new Request("https://olirm.pages.dev/api/chats/delete", { method: "POST", headers: bobHdrs, body: JSON.stringify({ conversation_id: "conv-a-1" }) }),
  idorEnv
);
assert.equal(delResp.status, 404, "Bob must get 404 when deleting Alice's conversation");
assert.equal(dbState.conversations.some((c) => c.id === "conv-a-1"), true, "Alice's chat must still exist");

// Bob tries to append into Alice's conversation_id -> must NOT mutate Alice's conversation
const saveResp = await handleChatSaveTurn(
  new Request("https://olirm.pages.dev/api/chats/messages", { method: "POST", headers: bobHdrs, body: JSON.stringify({ conversation_id: "conv-a-1", user_text: "injected" }) }),
  idorEnv
);
const saveJson = await saveResp.json();
assert.notEqual(saveJson.conversation_id, "conv-a-1", "Bob must not append into Alice's conversation");

// Bob updates preferences -> Alice's preferences must remain untouched
await handleUpdatePreferences(
  new Request("https://olirm.pages.dev/api/user/preferences", { method: "POST", headers: bobHdrs, body: JSON.stringify({ design_theme: "pink" }) }),
  idorEnv
);
assert.equal(dbState.preferences.find((p) => p.user_id === "user-a").design_theme, "aurora", "Alice's theme must not change");

// Bob lists memories -> must NOT see Alice's memories
const memResp = await handleMemoryList(new Request("https://olirm.pages.dev/api/memory", { headers: bobHdrs }), idorEnv);
const memJson = await memResp.json();
assert.equal((memJson.memories || []).length, 0, "Bob must not see Alice's memories");

// ===== Audit Item 8: CSRF fail-closed when neither CSRF_SECRET nor PASSWORD_PEPPER is set =====
await assert.rejects(
  () => deriveSessionCsrfToken(sessA, {}),
  /CSRF signing secret is not configured/,
  "deriveSessionCsrfToken must throw when no secret is configured"
);
const missingSecretCsrfCheck = await verifyCsrfAndOrigin(goodCsrfReq, new URL(goodCsrfReq.url), {});
assert.equal(missingSecretCsrfCheck.ok, false, "verifyCsrfAndOrigin must fail closed without secret");
assert.equal(missingSecretCsrfCheck.status, 503, "verifyCsrfAndOrigin must return 503 when secret is missing");

// Pre-auth endpoints accept stale session cookies from trusted Origin without X-CSRF-Token (prevents post-cleanup lockout)
const staleCookieLoginReq = new Request("https://olirm.pages.dev/api/auth/login", {
  method: "POST",
  headers: { Origin: "https://olirm.pages.dev", Cookie: "olirm_session=expired-revoked-cookie" },
});
assert.equal(
  (await verifyCsrfAndOrigin(staleCookieLoginReq, new URL(staleCookieLoginReq.url), csrfEnv)).ok,
  true,
  "Pre-auth login must not be blocked by a stale session cookie from trusted Origin"
);
const evilOriginLoginReq = new Request("https://olirm.pages.dev/api/auth/login", {
  method: "POST",
  headers: { Origin: "https://evil.example", Cookie: "olirm_session=expired-revoked-cookie" },
});
assert.equal(
  (await verifyCsrfAndOrigin(evilOriginLoginReq, new URL(evilOriginLoginReq.url), csrfEnv)).ok,
  false,
  "Pre-auth login from untrusted Origin must still be blocked"
);
const noCsrfPrefsReq = new Request("https://olirm.pages.dev/api/user/preferences", {
  method: "POST",
  headers: { Origin: "https://olirm.pages.dev", Cookie: `olirm_session=${sessA}` },
});
assert.equal(
  (await verifyCsrfAndOrigin(noCsrfPrefsReq, new URL(noCsrfPrefsReq.url), csrfEnv)).ok,
  false,
  "Authenticated state-changing POST without X-CSRF-Token must still be blocked"
);

// ===== Audit Item 4: Atomic single-statement enforceRateLimit concurrency test =====
const rlStore = new Map();
let rlSqlCalls = 0;
const atomicRlEnv = {
  DB: {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async first() {
              rlSqlCalls += 1;
              assert.ok(sql.includes("INSERT INTO rate_limits"), "Rate limit must use single INSERT..ON CONFLICT..RETURNING statement");
              assert.ok(sql.includes("RETURNING"), "Rate limit statement must use RETURNING");
              await Promise.resolve();
              const [bucketKey, now, maxHits, windowMs] = params;
              const existing = rlStore.get(bucketKey);
              let next;
              if (!existing) {
                next = {
                  hit_count: 1,
                  window_start: now,
                  blocked_until: 1 > maxHits ? now + windowMs : null,
                  updated_at: now,
                };
              } else if (existing.blocked_until !== null && now < existing.blocked_until) {
                next = { ...existing, updated_at: now };
              } else if (now - existing.window_start >= windowMs) {
                next = {
                  hit_count: 1,
                  window_start: now,
                  blocked_until: 1 > maxHits ? now + windowMs : null,
                  updated_at: now,
                };
              } else {
                const hit = existing.hit_count + 1;
                next = {
                  hit_count: hit,
                  window_start: existing.window_start,
                  blocked_until: hit > maxHits ? existing.window_start + windowMs : null,
                  updated_at: now,
                };
              }
              rlStore.set(bucketKey, next);
              await Promise.resolve();
              return { hit_count: next.hit_count, window_start: next.window_start, blocked_until: next.blocked_until };
            },
            async run() {
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    },
  },
};
const parallelResults = await Promise.all(
  Array.from({ length: 20 }, () => enforceRateLimit(atomicRlEnv, "rl:gemini:u1", 5, 60000))
);
assert.equal(parallelResults.filter((r) => r.allowed).length, 5, "Exactly 5 of 20 parallel requests must be allowed");
assert.equal(parallelResults.filter((r) => !r.allowed).length, 15, "Exactly 15 of 20 parallel requests must be denied");
assert.equal(rlSqlCalls, 20, "Each enforceRateLimit call must execute exactly one SQL statement");

// ===== Audit Item 2: Admin takeover fix & email verification rollout =====
const adminEnv = { ADMIN_EMAILS: "boss@example.com" };
assert.equal(
  isAdminUser({ email: "boss@example.com", login_id: "boss@example.com", email_verified: false, role: "user" }, adminEnv),
  false,
  "Unverified email must NEVER grant admin via ADMIN_EMAILS"
);
assert.equal(
  isAdminUser({ email: "", login_id: "boss@example.com", email_verified: true, role: "user" }, adminEnv),
  false,
  "login_id alone must NEVER grant admin via ADMIN_EMAILS"
);
assert.equal(
  isAdminUser({ email: "boss@example.com", login_id: "boss@example.com", email_verified: true, role: "user" }, adminEnv),
  true,
  "Verified email matching ADMIN_EMAILS should grant admin"
);
assert.equal(
  isAdminUser({ email: "other@example.com", login_id: "other@example.com", email_verified: false, role: "admin" }, adminEnv),
  true,
  "Explicit admin role in DB grants admin"
);

// End-to-end signup -> password-required verify (revokes old sessions) -> login + legacy grace + token exposure + IP cooldown
const authState = {
  users: [],
  sessions: [],
  loginAttempts: new Map(),
  verifTokens: new Map(),
  rateLimits: new Map(),
  events: [],
};
const authDb = {
  prepare(sql) {
    const exec = {
      params: [],
      bind(...p) {
        this.params = p;
        return this;
      },
      async first() {
        const p = this.params;
        if (sql.includes("INSERT INTO rate_limits")) {
          const [key, now, maxHits, winMs] = p;
          const cur = authState.rateLimits.get(key);
          const hit = !cur || now - cur.window_start >= winMs ? 1 : cur.hit_count + 1;
          const ws = !cur || now - cur.window_start >= winMs ? now : cur.window_start;
          const bu = cur && cur.blocked_until && now < cur.blocked_until ? cur.blocked_until : hit > maxHits ? ws + winMs : null;
          const row = { hit_count: cur && cur.blocked_until && now < cur.blocked_until ? cur.hit_count : hit, window_start: ws, blocked_until: bu };
          authState.rateLimits.set(key, row);
          return row;
        }
        if (sql.includes("FROM users WHERE login_id = ?")) {
          return authState.users.find((u) => u.login_id === p[0]) || null;
        }
        if (sql.includes("FROM users WHERE id = ? AND email = ?")) {
          return authState.users.find((u) => u.id === p[0] && u.email === p[1]) || null;
        }
        if (sql.includes("FROM login_attempts WHERE login_id = ?")) {
          return authState.loginAttempts.get(p[0]) || null;
        }
        if (sql.includes("FROM email_verification_tokens WHERE token_hash = ?")) {
          return authState.verifTokens.get(p[0]) || null;
        }
        if (sql.includes("FROM user_preferences WHERE user_id = ?")) {
          return null;
        }
        return null;
      },
      async all() {
        return { results: [] };
      },
      async run() {
        const p = this.params;
        if (sql.startsWith("INSERT INTO users")) {
          authState.users.push({
            id: p[0],
            login_id: p[1],
            email: p[2],
            full_name: p[3],
            password_hash: p[4],
            password_salt: p[5],
            provider: "password",
            role: "user",
            email_verified: 0,
            email_verification_required: p[6],
          });
        } else if (sql.startsWith("INSERT INTO email_verification_tokens")) {
          authState.verifTokens.set(p[0], {
            token_hash: p[0],
            user_id: p[1],
            email: p[2],
            expires_at: p[3],
            used_at: null,
            created_at: p[4],
          });
        } else if (sql.startsWith("DELETE FROM email_verification_tokens WHERE user_id = ?")) {
          for (const [k, v] of authState.verifTokens.entries()) {
            if (v.user_id === p[0]) authState.verifTokens.delete(k);
          }
        } else if (sql.startsWith("UPDATE email_verification_tokens SET used_at = ?")) {
          const rec = authState.verifTokens.get(p[1]);
          if (rec && rec.used_at === null && rec.expires_at >= p[2]) {
            rec.used_at = p[0];
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        } else if (sql.startsWith("UPDATE users SET email_verified = 1")) {
          const u = authState.users.find((x) => x.id === p[1] && x.email === p[2]);
          if (u) {
            u.email_verified = 1;
            u.email_verification_required = 0;
          }
        } else if (sql.startsWith("DELETE FROM sessions WHERE user_id = ?")) {
          authState.sessions = authState.sessions.filter((s) => s.user_id !== p[0]);
        } else if (sql.startsWith("INSERT INTO login_attempts")) {
          authState.loginAttempts.set(p[0], { login_id: p[0], failed_attempts: p[1], locked_until: p[2], updated_at: p[3] });
        } else if (sql.startsWith("DELETE FROM login_attempts WHERE login_id = ?")) {
          authState.loginAttempts.delete(p[0]);
          if (p[1]) {
            const pref = String(p[1]).replace(/%$/, "");
            for (const k of Array.from(authState.loginAttempts.keys())) {
              if (k.startsWith(pref)) authState.loginAttempts.delete(k);
            }
          }
        } else if (sql.startsWith("INSERT INTO sessions")) {
          authState.sessions.push({ token_hash: p[0], user_id: p[1], created_at: p[2], expires_at: p[3] });
        } else if (sql.startsWith("INSERT INTO security_events")) {
          authState.events.push({ event_type: p[3], severity: p[4] });
        }
        return { meta: { changes: 1 } };
      },
    };
    return exec;
  },
};
const authEnv = {
  DB: authDb,
  CSRF_SECRET: "unit-test-csrf-secret",
  PASSWORD_PEPPER: "unit-test-pepper",
  REQUIRE_EMAIL_VERIFICATION: "true",
  TURNSTILE_SITE_KEY: "0x4AAA_public_test_site_key",
  TURNSTILE_SECRET_KEY: "",
};

const signupResp = await handleSignup(
  new Request("https://olirm.pages.dev/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://olirm.pages.dev", "CF-Connecting-IP": "198.51.100.10" },
    body: JSON.stringify({ full_name: "Test Alice", login_id: "alice@test.example", password: "StrongPassword!1" }),
  }),
  authEnv
);
const signupJson = await signupResp.json();
assert.equal(signupResp.status, 201);
assert.equal(signupJson.verification_required, true, "Email signup must require verification");
assert.equal(signupJson.token, undefined, "Signup pending verification must not issue a token");
assert.equal(authState.sessions.length, 0, "No session should exist before email verification");

const blockedLoginResp = await handleLogin(
  new Request("https://olirm.pages.dev/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://olirm.pages.dev", "CF-Connecting-IP": "198.51.100.42" },
    body: JSON.stringify({ login_id: "alice@test.example", password: "StrongPassword!1" }),
  }),
  authEnv
);
assert.equal(blockedLoginResp.status, 403, "Unverified new account login must return 403");
assert.equal((await blockedLoginResp.json()).verification_required, true);

// Seed a pre-existing session to verify that email verification revokes all older sessions
authState.sessions.push({ token_hash: "stale-old-session-hash", user_id: authState.users[0].id, created_at: 1000, expires_at: Date.now() + 60000 });
const rawVerifyTok = "vtok_0123456789abcdefghijklmnopqrstuvwxyz";
const verifyHashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawVerifyTok));
const verifyHashHex = Array.from(new Uint8Array(verifyHashBuf), (b) => b.toString(16).padStart(2, "0")).join("");
authState.verifTokens.set(verifyHashHex, {
  token_hash: verifyHashHex,
  user_id: authState.users[0].id,
  email: "alice@test.example",
  expires_at: Date.now() + 60000,
  used_at: null,
  created_at: Date.now(),
});
// Missing password -> 400 and token NOT consumed
const vNoPw = await handleVerifyEmail(
  new Request("https://olirm.pages.dev/api/auth/verify-email", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.42" },
    body: JSON.stringify({ token: rawVerifyTok }),
  }),
  authEnv
);
assert.equal(vNoPw.status, 400, "Email verification without password must return 400");
// Wrong password -> 401 and token NOT consumed
const vWrongPw = await handleVerifyEmail(
  new Request("https://olirm.pages.dev/api/auth/verify-email", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.42" },
    body: JSON.stringify({ token: rawVerifyTok, password: "WrongPassword!9" }),
  }),
  authEnv
);
assert.equal(vWrongPw.status, 401, "Email verification with wrong password must return 401");
assert.equal(authState.verifTokens.get(verifyHashHex).used_at, null, "Wrong password must not burn token");
assert.equal(authState.sessions.some((s) => s.user_id === authState.users[0].id), true, "Wrong password must not mutate sessions");
// Correct password -> 200, token consumed, old sessions revoked, cookies cleared
const vOk = await handleVerifyEmail(
  new Request("https://olirm.pages.dev/api/auth/verify-email", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.42" },
    body: JSON.stringify({ token: rawVerifyTok, password: "StrongPassword!1" }),
  }),
  authEnv
);
assert.equal(vOk.status, 200, "Valid verification token + password must return 200");
const vOkJson = await vOk.json();
assert.equal(vOkJson.sessions_revoked, true, "Response must report sessions revoked");
assert.equal(authState.sessions.some((s) => s.user_id === authState.users[0].id), false, "Old sessions must be revoked after email verification");
const vReplay = await handleVerifyEmail(
  new Request("https://olirm.pages.dev/api/auth/verify-email", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.42" },
    body: JSON.stringify({ token: rawVerifyTok, password: "StrongPassword!1" }),
  }),
  authEnv
);
assert.equal(vReplay.status, 401, "Replayed verification token must be rejected");
authState.users[0].email_verified = 1;
authState.users[0].email_verification_required = 0;

// Legacy user grace + SameSite=Lax cookie check
const legacyHash = await hashPassword("LegacyPass!1", undefined, authEnv.PASSWORD_PEPPER);
authState.users.push({
  id: "legacy-1",
  login_id: "boss@example.com",
  email: "boss@example.com",
  full_name: "Legacy Boss",
  password_hash: legacyHash.hashHex,
  password_salt: legacyHash.saltHex,
  provider: "password",
  role: "user",
  email_verified: 0,
  email_verification_required: 0,
});
const legacyLoginResp = await handleLogin(
  new Request("https://olirm.pages.dev/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://olirm.pages.dev", "CF-Connecting-IP": "198.51.100.50" },
    body: JSON.stringify({ login_id: "boss@example.com", password: "LegacyPass!1" }),
  }),
  authEnv
);
const legacyLoginJson = await legacyLoginResp.json();
assert.equal(legacyLoginResp.status, 200, "Legacy unverified password user must not be locked out");
assert.equal(legacyLoginJson.user.email_verified, false);
assert.equal(isAdminUser(legacyLoginJson.user, { ADMIN_EMAILS: "boss@example.com" }), false);

// ===== Audit Item 3 + SameSite=Lax verification =====
assert.equal(legacyLoginJson.token, undefined, "Browser login response must NOT include raw session token");
const legacySetCookies = legacyLoginResp.headers.getSetCookie
  ? legacyLoginResp.headers.getSetCookie().join(";")
  : legacyLoginResp.headers.get("Set-Cookie") || "";
assert.ok(legacySetCookies.includes("olirm_session=") && legacySetCookies.includes("HttpOnly"), "Browser login must set HttpOnly session cookie");
assert.ok(legacySetCookies.includes("SameSite=Lax") && !legacySetCookies.includes("SameSite=None"), "Same-origin olirm.pages.dev login must use SameSite=Lax");
assert.equal(resolveCookieSameSite(new Request("https://olirm.pages.dev/api/auth/login", { headers: { Origin: "https://olirm.pages.dev" } })), "Lax");
assert.equal(resolveCookieSameSite(new Request("https://olirm.pages.dev/api/auth/google/callback"), "https://olirm.pages.dev/app"), "Lax");
assert.equal(resolveCookieSameSite(new Request("https://olirm.pages.dev/api/auth/login", { headers: { Origin: "https://abdullahkhalid0053.github.io" } })), "None");
assert.equal(resolveCookieSameSite(new Request("https://olirm.pages.dev/api/auth/google/callback"), "https://abdullahkhalid0053.github.io/Olirm/"), "None");

const cliLoginResp = await handleLogin(
  new Request("https://olirm.pages.dev/api/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Olirm-Auth-Mode": "bearer",
      "CF-Connecting-IP": "198.51.100.51",
    },
    body: JSON.stringify({ login_id: "alice@test.example", password: "StrongPassword!1" }),
  }),
  authEnv
);
const cliLoginJson = await cliLoginResp.json();
assert.equal(cliLoginResp.status, 200);
assert.ok(typeof cliLoginJson.token === "string" && cliLoginJson.token.length > 20, "Non-browser bearer opt-in must still receive token");
assert.equal(
  wantsBearerTokenResponse(new Request("https://olirm.pages.dev/api/auth/login", { headers: { Origin: "https://olirm.pages.dev", "X-Olirm-Auth-Mode": "bearer" } })),
  false,
  "Requests with Origin header must never receive raw bearer token"
);

// Check OAuth callbacks, docs/app.js, and server/mobile_call_ui.py
assert.ok(!src.includes("auth_token: sessionToken"), "OAuth callbacks must not emit auth_token in redirect hash");
const appJsSrc = fs.readFileSync(path.resolve("docs/app.js"), "utf8");
assert.ok(!appJsSrc.includes("setItem(TOKEN_STORAGE_KEY"), "docs/app.js must not store session token in localStorage");
assert.ok(!appJsSrc.includes('headers["Authorization"] = "Bearer "'), "docs/app.js must not send Authorization: Bearer");
assert.ok(!appJsSrc.includes("handleEmailVerificationToken("), "docs/app.js must NOT auto-verify email on page load");
assert.ok(appJsSrc.includes("openVerifyEmailPane("), "docs/app.js must open password-confirm verify_email pane");
const mobileUiSrc = fs.readFileSync(path.resolve("server/mobile_call_ui.py"), "utf8");
assert.ok(!mobileUiSrc.includes("handleEmailVerificationToken("), "mobile_call_ui.py must NOT auto-verify email on page load");

// ===== Audit Item 5: Per-IP cooldown (attacker IP cannot lock out victim IP) =====
for (let i = 0; i < 6; i++) {
  await handleLogin(
    new Request("https://olirm.pages.dev/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://olirm.pages.dev", "CF-Connecting-IP": "203.0.113.99" },
      body: JSON.stringify({ login_id: "alice@test.example", password: "WrongPassword!9" }),
    }),
    authEnv
  );
}
const attackerLockedResp = await handleLogin(
  new Request("https://olirm.pages.dev/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://olirm.pages.dev", "CF-Connecting-IP": "203.0.113.99" },
    body: JSON.stringify({ login_id: "alice@test.example", password: "StrongPassword!1" }),
  }),
  authEnv
);
assert.equal(attackerLockedResp.status, 429, "Attacker IP must be temporarily cooled down after repeated failures");
assert.ok(attackerLockedResp.headers.get("Retry-After"), "Per-IP cooldown must include Retry-After header");
const victimOkResp = await handleLogin(
  new Request("https://olirm.pages.dev/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://olirm.pages.dev", "CF-Connecting-IP": "198.51.100.77" },
    body: JSON.stringify({ login_id: "alice@test.example", password: "StrongPassword!1" }),
  }),
  authEnv
);
assert.equal(victimOkResp.status, 200, "Victim IP with correct password must NOT be locked out by attacker IP");

// ===== Audit Item 7: Turnstile site key exposure (never leaks secret key) =====
const provResp = handleAuthProviders({
  TURNSTILE_SITE_KEY: "0x4AAA_public_site_key",
  TURNSTILE_SECRET_KEY: "super-secret-turnstile-value",
});
const provText = await provResp.text();
const provJson = JSON.parse(provText);
assert.equal(provJson.turnstile.enabled, true);
assert.equal(provJson.turnstile.site_key, "0x4AAA_public_site_key");
assert.ok(!provText.includes("super-secret-turnstile-value"), "TURNSTILE_SECRET_KEY must never be leaked");
assert.ok(computeLockoutDurationMs(4) === 0 && computeLockoutDurationMs(5) === 60000 && computeLockoutDurationMs(12) === 15 * 60 * 1000);

// ===== Live 30-Point Upgrade Tests (#1, #3/#10, #4, #6, #7, #8, #9, #11, #14) =====
assert.equal(inspectRequestWaf(new Request("https://olirm.pages.dev/.env"), new URL("https://olirm.pages.dev/.env")).blocked, true, "WAF must block /.env");
assert.equal(inspectRequestWaf(new Request("https://olirm.pages.dev/api/../../etc/passwd"), new URL("https://olirm.pages.dev/api/../../etc/passwd")).blocked, true, "WAF must block path traversal");
assert.equal(inspectRequestWaf(new Request("https://olirm.pages.dev/api/chats?q=union%20select%201"), new URL("https://olirm.pages.dev/api/chats?q=union%20select%201")).blocked, true, "WAF must block SQLi");
assert.equal(inspectRequestWaf(new Request("https://olirm.pages.dev/api/auth/providers", { headers: { "User-Agent": "sqlmap/1.7" } }), new URL("https://olirm.pages.dev/api/auth/providers")).blocked, true, "WAF must block scanner UA");
assert.equal(inspectRequestWaf(new Request("https://olirm.pages.dev/api/auth/providers"), new URL("https://olirm.pages.dev/api/auth/providers")).blocked, false, "WAF must allow normal request");
assert.equal(inspectRequestWaf(new Request("https://olirm.pages.dev/api/auth/google/callback?code=abc&state=xyz"), new URL("https://olirm.pages.dev/api/auth/google/callback?code=abc&state=xyz")).blocked, false, "WAF must allow OAuth callback");

assert.equal(validateOutboundUrl("http://api.openai.com/v1/chat/completions").ok, false, "Must block HTTP");
assert.equal(validateOutboundUrl("https://127.0.0.1/secret").ok, false, "Must block loopback IP");
assert.equal(validateOutboundUrl("https://169.254.169.254/latest/meta-data").ok, false, "Must block metadata IP");
assert.equal(validateOutboundUrl("https://[::1]/secret").ok, false, "Must block IPv6 loopback");
assert.equal(validateOutboundUrl("https://evil.example/exfil").ok, false, "Must block non-allowlisted host");
assert.equal(validateOutboundUrl("https://api.openai.com/v1/chat/completions").ok, true, "Must allow api.openai.com");
assert.equal(validateOutboundUrl("https://generativelanguage.googleapis.com/v1alpha/auth_tokens").ok, true, "Must allow Gemini API");

const encEnv = { DATA_ENCRYPTION_KEY: "super-strong-test-key-for-aes-gcm" };
const cipher = await encryptField("Secret study note", encEnv);
assert.ok(cipher.startsWith("enc:v1:"), "Encrypted field must have enc:v1 prefix");
assert.notEqual(cipher, "Secret study note", "Ciphertext must differ from plaintext");
assert.equal(await decryptField(cipher, encEnv), "Secret study note", "Decrypt must round-trip");
assert.equal(await decryptField("legacy plaintext row", encEnv), "legacy plaintext row", "Plaintext rows must pass through");
assert.equal(await encryptField("unchanged", {}), "unchanged", "Missing key keeps backward compatibility");

const signEnv = { SIGNED_URL_SECRET: "test-signing-secret" };
const signed = await createSignedResourceUrl(signEnv, "resources/algo-exams/mid1.pdf", 60);
assert.equal((await verifySignedResourceUrl(signEnv, new URL("https://olirm.pages.dev" + signed.signed_url))).ok, true, "Valid signed URL must pass");
assert.equal((await verifySignedResourceUrl(signEnv, new URL("https://olirm.pages.dev" + signed.signed_url.slice(0, -1) + (signed.signed_url.endsWith("0") ? "1" : "0")))).ok, false, "Tampered signed URL must fail");
assert.equal((await verifySignedResourceUrl(signEnv, new URL("https://olirm.pages.dev/api/resources/signed?path=resources/a.pdf&exp=1&sig=" + "a".repeat(64)))).ok, false, "Expired signed URL must fail");

const loginErrDb = {
  prepare(sql) {
    return {
      bind(...params) {
        return {
          async first() {
            if (sql.includes("INSERT INTO rate_limits")) return { hit_count: 1, window_start: params[1], blocked_until: null };
            return null;
          },
          async run() { return { meta: { changes: 1 } }; },
        };
      },
    };
  },
};
const emptyLoginResp = await handleLogin(new Request("https://olirm.pages.dev/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login_id: "", password: "" }) }), { DB: loginErrDb });
assert.equal((await emptyLoginResp.json()).error, UNIFORM_LOGIN_ERROR, "Empty login must use uniform error");

const devSessions = [];
const devUsers = [
  { id: "user-a", login_id: "alice@test.com", email: "alice@test.com", full_name: "Alice", provider: "password", role: "user" },
  { id: "user-b", login_id: "bob@test.com", email: "bob@test.com", full_name: "Bob", provider: "password", role: "user" },
];
const devDb = {
  prepare(sql) {
    return {
      bind(...params) {
        return {
          async first() {
            if (sql.includes("INSERT INTO rate_limits")) return { hit_count: 1, window_start: params[1], blocked_until: null };
            if (sql.includes("FROM sessions s INNER JOIN users u")) {
              const s = devSessions.find((x) => x.token_hash === params[0] && x.expires_at > params[1]);
              if (!s) return null;
              const u = devUsers.find((x) => x.id === s.user_id);
              return u ? { ...u, token_hash: s.token_hash, expires_at: s.expires_at } : null;
            }
            if (sql.includes("SELECT token_hash FROM sessions WHERE user_id = ? AND token_hash LIKE ?")) {
              const pref = String(params[1]).replace(/%$/, "");
              return devSessions.find((x) => x.user_id === params[0] && x.token_hash.startsWith(pref)) || null;
            }
            return null;
          },
          async all() {
            if (sql.includes("FROM sessions WHERE user_id = ?")) {
              return { results: devSessions.filter((x) => x.user_id === params[0] && x.expires_at > params[1]) };
            }
            return { results: [] };
          },
          async run() {
            if (sql.startsWith("INSERT INTO sessions") && params.length === 9) {
              devSessions.push({ token_hash: params[0], user_id: params[1], created_at: params[2], expires_at: params[3], user_agent: params[4], country: params[5], ip_hash: params[6], device_label: params[7], last_seen_at: params[8] });
            } else if (sql.startsWith("DELETE FROM sessions WHERE user_id = ? AND token_hash = ?")) {
              const idx = devSessions.findIndex((x) => x.user_id === params[0] && x.token_hash === params[1]);
              if (idx !== -1) devSessions.splice(idx, 1);
            }
            return { meta: { changes: 1 } };
          },
        };
      },
    };
  },
};
const devEnv = { DB: devDb };
const aTok1 = await createSession(devEnv, "user-a", new Request("https://olirm.pages.dev/api/auth/login", { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0", "CF-IPCountry": "PK" } }));
const aTok2 = await createSession(devEnv, "user-a", new Request("https://olirm.pages.dev/api/auth/login", { headers: { "User-Agent": "Mozilla/5.0 (iPhone) Safari/17.0", "CF-IPCountry": "PK" } }));
const bTok1 = await createSession(devEnv, "user-b", new Request("https://olirm.pages.dev/api/auth/login", { headers: { "User-Agent": "Mozilla/5.0 (Macintosh) Firefox/131.0", "CF-IPCountry": "US" } }));
const aListJson = await (await handleListSessions(new Request("https://olirm.pages.dev/api/auth/sessions", { headers: { Authorization: "Bearer " + aTok1 } }), devEnv)).json();
assert.equal(aListJson.ok, true);
assert.equal(aListJson.sessions.length, 2, "Alice must see only her 2 devices, not Bob's");
const bobDevId = devSessions.find((x) => x.user_id === "user-b").token_hash.slice(0, 16);
assert.equal((await handleRevokeSession(new Request("https://olirm.pages.dev/api/auth/sessions/revoke", { method: "POST", headers: { Authorization: "Bearer " + aTok1, "Content-Type": "application/json" }, body: JSON.stringify({ session_id: bobDevId }) }), devEnv)).status, 404);
const otherAliceId = aListJson.sessions.find((s) => !s.is_current).session_id;
assert.equal((await handleRevokeSession(new Request("https://olirm.pages.dev/api/auth/sessions/revoke", { method: "POST", headers: { Authorization: "Bearer " + aTok1, "Content-Type": "application/json" }, body: JSON.stringify({ session_id: otherAliceId }) }), devEnv)).status, 200);
assert.ok(aTok2 && bTok1);

const auditRows = [];
const chainDb = {
  prepare(sql) {
    return {
      async first() {
        if (sql.includes("SELECT seq, entry_hash FROM security_events")) return auditRows.length ? auditRows[auditRows.length - 1] : null;
        return null;
      },
      async all() {
        if (sql.includes("FROM security_events WHERE seq IS NOT NULL")) return { results: auditRows.slice() };
        return { results: [] };
      },
      bind(...params) {
        return {
          async first() { return null; },
          async all() { return { results: [] }; },
          async run() {
            if (sql.includes("INSERT INTO security_events") && params.length === 13) {
              auditRows.push({ id: params[0], user_id: params[1], login_id: params[2], event_type: params[3], severity: params[4], ip_hash: params[5], country: params[6], user_agent: params[7], details: params[8], created_at: params[9], seq: params[10], prev_hash: params[11], entry_hash: params[12] });
            }
            return { meta: { changes: 1 } };
          },
        };
      },
    };
  },
};
const auditEnv = { DB: chainDb, AUDIT_HMAC_SECRET: "audit-test-secret" };
await recordSecurityEvent(auditEnv, null, { eventType: "ev1", severity: "info", details: "first" });
await recordSecurityEvent(auditEnv, null, { eventType: "ev2", severity: "warning", details: "second" });
assert.equal((await verifyAuditLogChain(auditEnv)).verified, true, "Intact hash-chained audit log must verify");
auditRows[0].details = "TAMPERED";
assert.equal((await verifyAuditLogChain(auditEnv)).verified, false, "Tampered audit log row must fail verification");

const gwToken = await createSession(idorEnv, "admin-u");
dbState.users.push({ id: "admin-u", login_id: "admin@example.com", email: "admin@example.com", full_name: "Admin", provider: "password", role: "admin" });
const gwEnv = { DB: idorDb, ADMIN_GATEWAY_SECRET: "top-secret-gate" };
assert.equal((await requireAdmin(new Request("https://olirm.pages.dev/api/admin/summary", { headers: { Authorization: "Bearer " + gwToken } }), gwEnv)).errorResponse.status, 403);
assert.ok((await requireAdmin(new Request("https://olirm.pages.dev/api/admin/summary", { headers: { Authorization: "Bearer " + gwToken, "X-Olirm-Admin-Gate": "top-secret-gate" } }), gwEnv)).auth);

let calls = 0;
const flightMap = new Map();
const [sf1, sf2, sf3] = await Promise.all([
  withSingleflight(flightMap, "k1", async () => { calls++; await new Promise((r) => setTimeout(r, 15)); return 42; }),
  withSingleflight(flightMap, "k1", async () => { calls++; return 99; }),
  withSingleflight(flightMap, "k1", async () => { calls++; return 100; }),
]);
assert.equal(calls, 1);
assert.equal(sf1, 42); assert.equal(sf2, 42); assert.equal(sf3, 42);

// ===== Admin TOTP 2FA (RFC 6238), Safe Rotation, Upgrade from main Schema, Anti-Replay & REQUIRE_ADMIN_2FA =====
{
  const totpSecret = generateTotpSecret();
  assert.equal(totpSecret.length, 32, "TOTP secret should be 32 Base32 chars (160 bits)");
  const fixedMs = 1700000000000;
  const codeNow = await generateTotpCode(totpSecret, fixedMs);
  assert.match(codeNow, /^\d{6}$/, "TOTP code must be 6 digits");
  const ok1 = await verifyTotpCode(totpSecret, codeNow, fixedMs, 0);
  assert.equal(ok1.ok, true, "Valid TOTP code must verify");
  const replay = await verifyTotpCode(totpSecret, codeNow, fixedMs, ok1.step);
  assert.equal(replay.ok, false, "Replayed TOTP step must be rejected");
  const wrong = await verifyTotpCode(totpSecret, codeNow === "000000" ? "111111" : "000000", fixedMs, 0);
  assert.equal(wrong.ok, false, "Wrong TOTP code must be rejected");

  const tUsers = [
    { id: "admin-2fa", login_id: "adm@olirm.test", email: "adm@olirm.test", full_name: "Adm", provider: "google", role: "admin", email_verified: 1 },
    { id: "admin-main-active", login_id: "adm-old@olirm.test", email: "adm-old@olirm.test", full_name: "OldAdm", provider: "google", role: "admin", email_verified: 1 },
    { id: "admin-main-mid", login_id: "adm-mid@olirm.test", email: "adm-mid@olirm.test", full_name: "MidAdm", provider: "google", role: "admin", email_verified: 1 },
  ];
  const tSessions = [];
  const tTotp = new Map();
  const tEvents = [];
  const tDb = {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async first() {
              if (sql.includes("INSERT INTO rate_limits")) return { hit_count: 1, window_start: params[1], blocked_until: null };
              if (sql.includes("FROM sessions s INNER JOIN users u")) {
                const s = tSessions.find((x) => x.token_hash === params[0] && x.expires_at > params[1]);
                if (!s) return null;
                const u = tUsers.find((x) => x.id === s.user_id);
                return u ? { ...u, token_hash: s.token_hash, expires_at: s.expires_at, mfa_verified_at: s.mfa_verified_at || 0 } : null;
              }
              if (sql.includes("FROM admin_totp WHERE user_id = ?")) {
                const r = tTotp.get(params[0]);
                return r ? { ...r } : null;
              }
              if (sql.includes("SELECT seq, entry_hash FROM security_events")) return null;
              return null;
            },
            async all() { return { results: [] }; },
            async run() {
              if (sql.includes("INSERT INTO sessions")) {
                tSessions.push({ token_hash: params[0], user_id: params[1], created_at: params[2], expires_at: params[3], mfa_verified_at: 0 });
              } else if (sql.includes("INSERT INTO admin_totp") && sql.includes("pending_secret_enc")) {
                const uid = params[0];
                const pendEnc = params[1];
                const prev = tTotp.get(uid);
                if (prev) {
                  prev.pending_secret_enc = pendEnc;
                  prev.updated_at = params[3];
                } else {
                  tTotp.set(uid, { user_id: uid, secret_enc: "", pending_secret_enc: pendEnc, enabled: 0, recovery_codes_json: null, last_step: 0 });
                }
              } else if (sql.includes("UPDATE admin_totp SET secret_enc = COALESCE(NULLIF(pending_secret_enc, ''), secret_enc)")) {
                const r = tTotp.get(params[3]);
                if (r) {
                  r.secret_enc = r.pending_secret_enc && r.pending_secret_enc !== "" ? r.pending_secret_enc : r.secret_enc;
                  r.pending_secret_enc = null;
                  r.enabled = 1;
                  r.recovery_codes_json = params[0];
                  r.last_step = params[1];
                }
              } else if (sql.includes("UPDATE admin_totp SET recovery_codes_json = ?, last_step = ?") && sql.includes("last_step < ?")) {
                const r = tTotp.get(params[3]);
                if (!r || r.last_step >= params[4]) return { meta: { changes: 0 } };
                r.recovery_codes_json = params[0];
                r.last_step = params[1];
                return { meta: { changes: 1 } };
              } else if (sql.includes("UPDATE admin_totp SET last_step = ?") && sql.includes("last_step < ?")) {
                const r = tTotp.get(params[2]);
                if (!r || r.last_step >= params[3]) return { meta: { changes: 0 } };
                r.last_step = params[0];
                return { meta: { changes: 1 } };
              } else if (sql.includes("UPDATE admin_totp SET recovery_codes_json = ?") && sql.includes("AND recovery_codes_json = ?")) {
                const r = tTotp.get(params[2]);
                if (!r || String(r.recovery_codes_json || "[]") !== String(params[3])) return { meta: { changes: 0 } };
                r.recovery_codes_json = params[0];
                return { meta: { changes: 1 } };
              } else if (sql.includes("DELETE FROM admin_totp WHERE user_id = ?")) {
                tTotp.delete(params[0]);
              } else if (sql.includes("UPDATE sessions SET mfa_verified_at = NULL WHERE user_id = ?")) {
                for (const s of tSessions) {
                  if (s.user_id === params[0]) s.mfa_verified_at = 0;
                }
              } else if (sql.includes("UPDATE sessions SET mfa_verified_at = ?")) {
                const s = tSessions.find((x) => x.token_hash === params[1]);
                if (s) s.mfa_verified_at = params[0];
              } else if (sql.includes("INSERT INTO security_events")) {
                tEvents.push(params[3]);
              }
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
  const tEnv = { DB: tDb, CSRF_SECRET: "test-csrf-2fa", DATA_ENCRYPTION_KEY: "test-enc-2fa-key", REQUIRE_ADMIN_2FA: "1" };
  const tokA = await createSession(tEnv, "admin-2fa");
  const tokB = await createSession(tEnv, "admin-2fa");

  // REQUIRE_ADMIN_2FA blocks unenrolled admin
  const unenrolled = await requireAdmin(new Request("https://olirm.pages.dev/api/admin/summary", { headers: { Authorization: "Bearer " + tokA } }), tEnv);
  assert.equal(unenrolled.errorResponse.status, 403);
  assert.equal((await unenrolled.errorResponse.json()).mfa_setup_required, true);

  // Setup fails closed (503) if no encryption key is configured
  const noKeyResp = await handleAdmin2faSetup(new Request("https://olirm.pages.dev/api/admin/2fa/setup", { method: "POST", headers: { Authorization: "Bearer " + tokA } }), { DB: tDb });
  assert.equal(noKeyResp.status, 503, "2FA setup must fail closed without encryption secret");

  // Setup stores encrypted secret in pending_secret_enc (not plaintext, secret_enc still '')
  const setupResp = await handleAdmin2faSetup(new Request("https://olirm.pages.dev/api/admin/2fa/setup", { method: "POST", headers: { Authorization: "Bearer " + tokA } }), tEnv);
  const setupJson = await setupResp.json();
  assert.equal(setupResp.status, 200);
  assert.equal(setupJson.pending, true);
  assert.ok(setupJson.otpauth_uri.startsWith("otpauth://totp/"));
  assert.ok(tTotp.get("admin-2fa").pending_secret_enc.startsWith("enc:v1:"), "Pending TOTP secret must be encrypted at rest");
  assert.notEqual(tTotp.get("admin-2fa").pending_secret_enc, setupJson.secret);
  assert.equal(tTotp.get("admin-2fa").secret_enc, "", "New setup must explicitly write empty string for NOT NULL secret_enc");

  // Enable with valid TOTP code promotes pending_secret_enc -> secret_enc and returns 8 XXXXX-XXXXX recovery codes
  const enableCode = await generateTotpCode(setupJson.secret, Date.now());
  const enableResp = await handleAdmin2faEnable(new Request("https://olirm.pages.dev/api/admin/2fa/enable", { method: "POST", headers: { Authorization: "Bearer " + tokA, "Content-Type": "application/json" }, body: JSON.stringify({ code: enableCode }) }), tEnv);
  const enableJson = await enableResp.json();
  assert.equal(enableResp.status, 200);
  assert.equal(enableJson.enabled, true);
  assert.equal(enableJson.recovery_codes.length, 8);
  assert.match(enableJson.recovery_codes[0], /^[0-9A-F]{5}-[0-9A-F]{5}$/, "New recovery codes must be 10 hex chars (XXXXX-XXXXX)");
  assert.equal(tTotp.get("admin-2fa").pending_secret_enc, null);
  assert.ok(tTotp.get("admin-2fa").secret_enc.startsWith("enc:v1:"));

  // Status reflects enabled + verified on tokA
  const statusA = await (await handleAdmin2faStatus(new Request("https://olirm.pages.dev/api/admin/2fa/status", { headers: { Authorization: "Bearer " + tokA } }), tEnv)).json();
  assert.equal(statusA.enabled, true);
  assert.equal(statusA.mfa_verified, true);
  assert.equal(statusA.pending_setup, false);
  assert.equal(statusA.recovery_codes_remaining, 8);

  // Abandoned rotation preserves active secret, enabled=1, and existing recovery codes
  const activeSecretEncBefore = tTotp.get("admin-2fa").secret_enc;
  const activeCodesBefore = tTotp.get("admin-2fa").recovery_codes_json;
  const rotResp = await handleAdmin2faSetup(new Request("https://olirm.pages.dev/api/admin/2fa/setup", { method: "POST", headers: { Authorization: "Bearer " + tokA } }), tEnv);
  const rotJson = await rotResp.json();
  assert.equal(rotResp.status, 200);
  assert.equal(tTotp.get("admin-2fa").enabled, 1, "Starting rotation must NOT disable active 2FA");
  assert.equal(tTotp.get("admin-2fa").secret_enc, activeSecretEncBefore);
  assert.equal(tTotp.get("admin-2fa").recovery_codes_json, activeCodesBefore);
  const badRotEnable = await handleAdmin2faEnable(new Request("https://olirm.pages.dev/api/admin/2fa/enable", { method: "POST", headers: { Authorization: "Bearer " + tokA, "Content-Type": "application/json" }, body: JSON.stringify({ code: "000000" }) }), tEnv);
  assert.equal(badRotEnable.status, 401);
  assert.equal(tTotp.get("admin-2fa").secret_enc, activeSecretEncBefore, "Failed rotation confirm must preserve active secret");
  // Confirming valid rotation code promotes the new secret
  const rotCode = await generateTotpCode(rotJson.secret, Date.now());
  const okRot = await handleAdmin2faEnable(new Request("https://olirm.pages.dev/api/admin/2fa/enable", { method: "POST", headers: { Authorization: "Bearer " + tokA, "Content-Type": "application/json" }, body: JSON.stringify({ code: rotCode }) }), tEnv);
  const okRotJson = await okRot.json();
  assert.equal(okRot.status, 200);
  assert.notEqual(tTotp.get("admin-2fa").secret_enc, activeSecretEncBefore);

  // tokB is NOT MFA-verified yet -> requireAdmin denies with mfa_required: true
  const deniedB = await requireAdmin(new Request("https://olirm.pages.dev/api/admin/summary", { headers: { Authorization: "Bearer " + tokB } }), tEnv);
  assert.equal(deniedB.errorResponse.status, 403);
  assert.equal((await deniedB.errorResponse.json()).mfa_required, true);

  // 5x parallel recovery-code replay -> EXACT 1 succeeds, 4 fail (optimistic concurrency guard)
  const rc1 = okRotJson.recovery_codes[0];
  const parRcResults = await Promise.all(
    Array.from({ length: 5 }, () =>
      handleAdmin2faVerify(new Request("https://olirm.pages.dev/api/admin/2fa/verify", { method: "POST", headers: { Authorization: "Bearer " + tokB, "Content-Type": "application/json" }, body: JSON.stringify({ code: rc1 }) }), tEnv)
    )
  );
  assert.equal(parRcResults.filter((r) => r.status === 200).length, 1, "Exactly 1 of 5 parallel recovery-code attempts may succeed");
  assert.equal(parRcResults.filter((r) => r.status === 401).length, 4);
  assert.ok((await requireAdmin(new Request("https://olirm.pages.dev/api/admin/summary", { headers: { Authorization: "Bearer " + tokB } }), tEnv)).auth);

  // Regenerate recovery codes rejects a recovery code (400), accepts fresh 6-digit TOTP (200)
  const regenBad = await handleAdmin2faRegenerateCodes(new Request("https://olirm.pages.dev/api/admin/2fa/recovery-codes/regenerate", { method: "POST", headers: { Authorization: "Bearer " + tokB, "Content-Type": "application/json" }, body: JSON.stringify({ code: okRotJson.recovery_codes[1] }) }), tEnv);
  assert.equal(regenBad.status, 400, "Regenerate must require a 6-digit TOTP code, not a recovery code");
  const nextStepTotp = await generateTotpCode(rotJson.secret, Date.now() + 30_000);
  const regenOk = await handleAdmin2faRegenerateCodes(new Request("https://olirm.pages.dev/api/admin/2fa/recovery-codes/regenerate", { method: "POST", headers: { Authorization: "Bearer " + tokB, "Content-Type": "application/json" }, body: JSON.stringify({ code: nextStepTotp }) }), tEnv);
  const regenJson = await regenOk.json();
  assert.equal(regenOk.status, 200);
  assert.equal(regenJson.recovery_codes.length, 8);

  // Upgrade compatibility #1: pre-existing main enabled=1 enrollment with pending_secret_enc=null and 8-char XXXX-XXXX recovery code
  const oldMainSecret = generateTotpSecret();
  const oldMainSecretEnc = await encryptTotpSecret(oldMainSecret, tEnv);
  const oldMainRc = "A1B2-C3D4";
  const oldMainRcHash = await hashRecoveryCode("admin-main-active", oldMainRc);
  tTotp.set("admin-main-active", {
    user_id: "admin-main-active",
    secret_enc: oldMainSecretEnc,
    pending_secret_enc: null,
    enabled: 1,
    recovery_codes_json: JSON.stringify([oldMainRcHash]),
    last_step: 0,
  });
  const tokOld = await createSession(tEnv, "admin-main-active");
  const verOldRc = await handleAdmin2faVerify(new Request("https://olirm.pages.dev/api/admin/2fa/verify", { method: "POST", headers: { Authorization: "Bearer " + tokOld, "Content-Type": "application/json" }, body: JSON.stringify({ code: oldMainRc }) }), tEnv);
  assert.equal(verOldRc.status, 200, "Pre-existing main 8-char recovery code must still verify after upgrade");

  // Upgrade compatibility #2: pre-existing main mid-setup row (enabled=0, pending_secret_enc=null, secret_enc populated)
  const midMainSecret = generateTotpSecret();
  const midMainSecretEnc = await encryptTotpSecret(midMainSecret, tEnv);
  tTotp.set("admin-main-mid", {
    user_id: "admin-main-mid",
    secret_enc: midMainSecretEnc,
    pending_secret_enc: null,
    enabled: 0,
    recovery_codes_json: null,
    last_step: 0,
  });
  const tokMid = await createSession(tEnv, "admin-main-mid");
  const midStatus = await (await handleAdmin2faStatus(new Request("https://olirm.pages.dev/api/admin/2fa/status", { headers: { Authorization: "Bearer " + tokMid } }), tEnv)).json();
  assert.equal(midStatus.pending_setup, true, "Mid-setup main row must report pending_setup=true");
  const midCode = await generateTotpCode(midMainSecret, Date.now());
  const midEnable = await handleAdmin2faEnable(new Request("https://olirm.pages.dev/api/admin/2fa/enable", { method: "POST", headers: { Authorization: "Bearer " + tokMid, "Content-Type": "application/json" }, body: JSON.stringify({ code: midCode }) }), tEnv);
  assert.equal(midEnable.status, 200, "Mid-setup main row must complete enable without restarting setup");
  assert.equal(tTotp.get("admin-main-mid").enabled, 1);

  // Disable requires verified session + valid recovery/TOTP code and clears mfa_verified_at
  const disResp = await handleAdmin2faDisable(new Request("https://olirm.pages.dev/api/admin/2fa/disable", { method: "POST", headers: { Authorization: "Bearer " + tokB, "Content-Type": "application/json" }, body: JSON.stringify({ code: regenJson.recovery_codes[0] }) }), tEnv);
  assert.equal(disResp.status, 200);
  assert.equal(tTotp.has("admin-2fa"), false);
  const tokBSession = tSessions.find((s) => s.user_id === "admin-2fa" && s.mfa_verified_at > 0);
  assert.equal(tokBSession, undefined, "Disabling 2FA must clear mfa_verified_at on all user sessions");
}

// ===== Gemini Anti-Bypass Atomic Quotas, Per-IP Caps, Fail-Closed & main-Schema Upgrade =====
{
  function makeQuotaDb(initialBudgets = new Map()) {
    const budgetMap = new Map(initialBudgets);
    const rlMap = new Map();
    const events = [];
    return {
      budgetMap,
      rlMap,
      events,
      prepare(sql) {
        return {
          bind(...params) {
            return {
              async first() {
                if (sql.includes("INSERT INTO rate_limits")) {
                  const [key, now, limit, winMs] = params;
                  const prev = rlMap.get(key);
                  let row;
                  if (!prev) {
                    row = { hit_count: 1, window_start: now, blocked_until: 1 > limit ? now + winMs : null };
                  } else if (prev.blocked_until && now < prev.blocked_until) {
                    row = { ...prev };
                  } else if (now - prev.window_start >= winMs) {
                    row = { hit_count: 1, window_start: now, blocked_until: 1 > limit ? now + winMs : null };
                  } else {
                    const nextHits = prev.hit_count + 1;
                    row = { hit_count: nextHits, window_start: prev.window_start, blocked_until: nextHits > limit ? prev.window_start + winMs : null };
                  }
                  rlMap.set(key, row);
                  return { ...row };
                }
                if (sql.includes("INSERT INTO ai_usage_budget") && sql.includes("last_accepted_nonce")) {
                  const [key, opCost, maxReq, maxMicro, nonce, now] = params;
                  const prev = budgetMap.get(key) || { request_count: 0, estimated_cost_microusd: 0, last_accepted_nonce: "", warn_sent: 0, updated_at: now };
                  const fits = prev.request_count + 1 <= maxReq && prev.estimated_cost_microusd + opCost <= maxMicro;
                  const next = fits
                    ? { ...prev, request_count: prev.request_count + 1, estimated_cost_microusd: prev.estimated_cost_microusd + opCost, last_accepted_nonce: nonce, updated_at: now }
                    : { ...prev, updated_at: now };
                  budgetMap.set(key, next);
                  return { ...next };
                }
                if (sql.includes("FROM ai_usage_budget WHERE period_key = ?")) return budgetMap.get(params[0]) || null;
                return null;
              },
              async all() { return { results: [] }; },
              async run() {
                if (sql.includes("UPDATE ai_usage_budget SET request_count = MAX(0")) {
                  const r = budgetMap.get(params[1]);
                  if (r) { r.request_count = Math.max(0, r.request_count - 1); r.estimated_cost_microusd = Math.max(0, r.estimated_cost_microusd - params[0]); }
                } else if (sql.includes("UPDATE ai_usage_budget SET warn_sent = 1")) {
                  const r = budgetMap.get(params[0]);
                  if (r) r.warn_sent = 1;
                } else if (sql.includes("INSERT INTO security_events")) {
                  events.push(params[3]);
                }
                return { meta: { changes: 1 } };
              },
            };
          },
        };
      },
    };
  }

  // Legacy daily/monthly USD spend cap test (compatible with main's GEMINI_DAILY_GLOBAL_REQUEST_LIMIT)
  const bDb = makeQuotaDb();
  const bEnv = { DB: bDb, GEMINI_DAILY_SPEND_CAP_USD: "0.02", GEMINI_MONTHLY_SPEND_CAP_USD: "0.05", GEMINI_DAILY_GLOBAL_REQUEST_LIMIT: "100" };
  const b1 = await enforceGeminiSpendAndQuota(bEnv, null, { operation: "live_session" });
  assert.equal(b1.allowed, true);
  const b2 = await enforceGeminiSpendAndQuota(bEnv, null, { operation: "live_session" });
  assert.equal(b2.allowed, false, "Second live session ($0.03 > $0.02 cap) must be blocked");
  const snap = await getGeminiBudgetSnapshot(bEnv);
  assert.equal(snap.daily_requests, 1, "Blocked call must not increment counter");
  assert.equal(snap.daily_cap_usd, 0.02);

  // Upgrade from existing main ai_usage_budget row (last_accepted_nonce="")
  const todayKey = "day:" + new Date().toISOString().slice(0, 10);
  const upgSeed = new Map([[todayKey, { request_count: 3, estimated_cost_microusd: 9000, last_accepted_nonce: "", warn_sent: 0, updated_at: Date.now() }]]);
  const upgDb = makeQuotaDb(upgSeed);
  const upgEnv = { DB: upgDb, GEMINI_DAILY_GLOBAL_LIMIT: "4", GEMINI_DAILY_PER_IP_LIMIT: "50", GEMINI_DAILY_SPEND_CAP_USD: "100", GEMINI_MONTHLY_SPEND_CAP_USD: "500" };
  assert.equal((await enforceGeminiSpendAndQuota(upgEnv, null, { operation: "paper_ai" })).allowed, true);
  assert.equal((await enforceGeminiSpendAndQuota(upgEnv, null, { operation: "paper_ai" })).allowed, false, "Upgraded main budget row must enforce remaining limit cleanly");

  // 30-way parallel burst against GEMINI_DAILY_GLOBAL_LIMIT=5 -> exact 5 allowed
  const qDb1 = makeQuotaDb();
  const qEnv1 = { DB: qDb1, GEMINI_DAILY_GLOBAL_LIMIT: "5", GEMINI_DAILY_PER_IP_LIMIT: "100", GEMINI_DAILY_SPEND_CAP_USD: "100", GEMINI_MONTHLY_SPEND_CAP_USD: "500" };
  const qPar = await Promise.all(
    Array.from({ length: 30 }, (_, i) =>
      enforceGeminiSpendAndQuota(qEnv1, new Request("https://olirm.pages.dev/api/papers/ask", { headers: { "CF-Connecting-IP": `198.51.100.${i + 1}` } }), { operation: "paper_ai", userId: `u-${i}` })
    )
  );
  assert.equal(qPar.filter((r) => r.allowed).length, 5, "Exactly 5 of 30 parallel requests must pass global daily Gemini limit");

  // Same-IP multi-account burst against GEMINI_DAILY_PER_IP_LIMIT=4 -> exact 4 allowed
  const qDb2 = makeQuotaDb();
  const qEnv2 = { DB: qDb2, GEMINI_DAILY_GLOBAL_LIMIT: "500", GEMINI_DAILY_PER_IP_LIMIT: "4", GEMINI_DAILY_SPEND_CAP_USD: "100", GEMINI_MONTHLY_SPEND_CAP_USD: "500" };
  const qSameIp = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      enforceGeminiSpendAndQuota(qEnv2, new Request("https://olirm.pages.dev/api/session", { headers: { "CF-Connecting-IP": "203.0.113.77" } }), { operation: "live_session", userId: `acct-${i}` })
    )
  );
  assert.equal(qSameIp.filter((r) => r.allowed).length, 4, "Same-IP multi-account burst must cap at GEMINI_DAILY_PER_IP_LIMIT");

  // Rotating-IP multi-account burst against GEMINI_DAILY_GLOBAL_LIMIT=6 -> exact 6 allowed
  const qDb3 = makeQuotaDb();
  const qEnv3 = { DB: qDb3, GEMINI_DAILY_GLOBAL_LIMIT: "6", GEMINI_DAILY_PER_IP_LIMIT: "50", GEMINI_DAILY_SPEND_CAP_USD: "100", GEMINI_MONTHLY_SPEND_CAP_USD: "500" };
  const qRotIp = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      enforceGeminiSpendAndQuota(qEnv3, new Request("https://olirm.pages.dev/api/session", { headers: { "CF-Connecting-IP": `192.0.2.${i + 1}` } }), { operation: "live_session", userId: `rot-${i}` })
    )
  );
  assert.equal(qRotIp.filter((r) => r.allowed).length, 6, "Rotating-IP multi-account burst must cap at GEMINI_DAILY_GLOBAL_LIMIT");

  // Fail-closed on D1 error
  const fcRes = await enforceGeminiSpendAndQuota(brokenEnv, null, { operation: "paper_ai" });
  assert.equal(fcRes.allowed, false);
  assert.equal(fcRes.status, 503);
  assert.equal((await enforceRateLimit(brokenEnv, "rl:quota:session:d:u1", 60, 86400000)).allowed, false);
  assert.equal((await enforceRateLimit(brokenEnv, "rl:session:u:u1", 25, 600000)).allowed, false);
  assert.equal((await enforceRateLimit(brokenEnv, "rl:paperask:u:u1", 40, 600000)).allowed, false);
  assert.equal((await enforceRateLimit(brokenEnv, "rl:2fa:u:u1", 8, 900000)).allowed, false);
  assert.equal((await enforceRateLimit(brokenEnv, "rl:admin2fa:setup:u1", 10, 900000)).allowed, false);

  // Static coverage checks for all 5 Gemini paths, D1 guest limits, and frontend wiring
  assert.ok(src.includes('operation: "live_session"'), "handleCreateSession must enforce global Gemini quota");
  assert.ok(src.includes('operation: "paper_ai"'), "handlePaperAiAsk must enforce global Gemini quota");
  assert.ok(src.includes('operation: "memory_extract"'), "handleMemoryExtract must enforce global Gemini quota");
  assert.ok(src.includes('operation: "live_lookup"'), "handleToolCall lookup_live_info must enforce global Gemini quota");
  assert.ok(src.includes('operation: "chat_translate"'), "translateChatTurnToEnglish must enforce global Gemini quota");
  assert.ok(src.includes("rl:gemini:guest:session:10m:"), "Guest voice sessions must use D1 enforceRateLimit");
  assert.ok(src.includes("rl:gemini:guest:paperask:10m:"), "Guest Paper AI must use D1 enforceRateLimit");
  assert.ok(src.includes("rl:gemini:guest:tool:10m:"), "Guest tool calls must use D1 enforceRateLimit");
  const appJsSrc = fs.readFileSync(path.resolve("docs/app.js"), "utf8");
  assert.ok(appJsSrc.includes('hashAuthOk === "1" || Boolean(legacyHashToken)'), "docs/app.js must hydrate legacy OAuth redirect via cookie /api/auth/me");
  assert.ok(appJsSrc.includes("/api/admin/2fa/status"), "docs/app.js must wire Admin 2FA controls");
  assert.ok(appJsSrc.includes("/api/admin/2fa/recovery-codes/regenerate"), "docs/app.js must wire recovery code regeneration");
}

// ===== Multipart Upload Rejection (415) & Tight CORS on fetch() Router =====
{
  const routerEnv = { DB: idorDb, CSRF_SECRET: "router-csrf-secret" };
  const evilOpt = await workerDefault.fetch(new Request("https://olirm.pages.dev/api/auth/me", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }), routerEnv, {});
  assert.equal(evilOpt.status, 403, "Disallowed CORS Origin OPTIONS must return 403");
  assert.equal(evilOpt.headers.get("Access-Control-Allow-Origin"), null);

  const mpResp = await workerDefault.fetch(new Request("https://olirm.pages.dev/api/papers/ask", { method: "POST", headers: { Origin: "https://olirm.pages.dev", "Content-Type": "multipart/form-data; boundary=----abc" }, body: "x" }), routerEnv, {});
  assert.equal(mpResp.status, 415, "multipart/form-data upload to API endpoint must be rejected with 415");

  const healthResp = await workerDefault.fetch(new Request("https://olirm.pages.dev/health", { headers: { Origin: "https://evil.example" } }), routerEnv, {});
  assert.equal(healthResp.headers.get("Access-Control-Allow-Origin"), null, "Evil origin must never receive ACAO header");
  assert.equal(healthResp.headers.get("Strict-Transport-Security"), "max-age=31536000; includeSubDomains; preload");
  assert.equal(healthResp.headers.get("X-Frame-Options"), "DENY");
  assert.ok((healthResp.headers.get("Content-Security-Policy") || "").includes("frame-ancestors 'none'"));
}

// ===== Security Alert Webhook (High/Warning fires, Info skipped, Private/HTTP blocked) =====
{
  const webhookCalls = [];
  const origFetch = ctx.fetch;
  ctx.fetch = async (url, init) => {
    webhookCalls.push({ url: String(url), method: init && init.method });
    return new Response("ok", { status: 200 });
  };
  try {
    const whEnv = { SECURITY_ALERT_WEBHOOK_URL: "https://alerts.example.com/hook" };
    await recordSecurityEvent(whEnv, null, { eventType: "ok_info", severity: "info", details: "skip" });
    assert.equal(webhookCalls.length, 0, "Info events must not trigger alert webhook");
    await recordSecurityEvent(whEnv, null, { eventType: "bad_event", severity: "high", details: "fire" });
    assert.equal(webhookCalls.length, 1, "High severity event must trigger alert webhook");
    const badWhEnv = { SECURITY_ALERT_WEBHOOK_URL: "http://127.0.0.1/internal" };
    await recordSecurityEvent(badWhEnv, null, { eventType: "ssrf_test", severity: "high", details: "blocked" });
    assert.equal(webhookCalls.length, 1, "HTTP/loopback alert webhook must be blocked by SSRF guard");
  } finally {
    ctx.fetch = origFetch;
  }
}

// ===== docs/_worker.js Edge Headers, HTTP->HTTPS Redirect, Strict CSP, Clickjacking & WAF =====
{
  const pagesSrc = fs.readFileSync(path.resolve("docs/_worker.js"), "utf8");
  const pagesEval = pagesSrc
    .replace(/export\s+const\s+/g, "const ")
    .replace(/export\s+function\s+/g, "function ")
    .replace(/export\s+default\s*(\{[\s\S]*\})\s*;?\s*$/, "globalThis.__pagesWorker = $1;");
  const pCtx = vm.createContext({ URL, Headers, Response, Request, JSON, String, Object, RegExp, console, fetch: async () => new Response("ok") });
  vm.runInContext(pagesEval + "\nglobalThis.__p = { checkEdgeWaf, getPagesCsp, getPagesPermissionsPolicy, PAGES_SECURITY_HEADERS };", pCtx, { filename: "_worker.js" });
  const pagesW = pCtx.__pagesWorker;
  const mockAssets = { fetch: async () => new Response("<html>ok</html>", { status: 200, headers: { "Content-Type": "text/html" } }) };

  const redir = await pagesW.fetch(new Request("http://olirm.pages.dev/app"), { ASSETS: mockAssets }, {});
  assert.equal(redir.status, 301, "HTTP request must redirect 301 to HTTPS");
  assert.equal(redir.headers.get("Location"), "https://olirm.pages.dev/app");

  const appSlashRedir = await pagesW.fetch(new Request("https://olirm.pages.dev/app/"), { ASSETS: mockAssets }, {});
  assert.equal(appSlashRedir.status, 301, "/app/ trailing slash must 301 redirect to /app");
  assert.equal(appSlashRedir.headers.get("Location"), "https://olirm.pages.dev/app");

  for (const route of ["/", "/app", "/privacy.html"]) {
    const r = await pagesW.fetch(new Request("https://olirm.pages.dev" + route), { ASSETS: mockAssets }, {});
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("X-Frame-Options"), "DENY");
    assert.equal(r.headers.get("Strict-Transport-Security"), "max-age=31536000; includeSubDomains; preload");
    const csp = r.headers.get("Content-Security-Policy") || "";
    assert.ok(csp.includes("frame-ancestors 'none'"), `Route ${route} CSP must include frame-ancestors 'none'`);
    assert.ok(csp.includes("upgrade-insecure-requests"), `Route ${route} CSP must include upgrade-insecure-requests`);
    assert.ok(Boolean(r.headers.get("Permissions-Policy")), `Route ${route} must include Permissions-Policy`);
  }
  const envBlocked = await pagesW.fetch(new Request("https://olirm.pages.dev/.env"), { ASSETS: mockAssets }, {});
  assert.equal(envBlocked.status, 403);

  // Sharded resource proxy routing tests (legacy GitHub Pages + dedicated GitHub data repos + manifest)
  vm.runInContext("globalThis.__r = { resolveResourceUpstream, RESOURCE_SHARD_REPOS };", pCtx);
  const { resolveResourceUpstream, RESOURCE_SHARD_REPOS } = pCtx.__r;
  assert.equal(RESOURCE_SHARD_REPOS.p2, "abdullahkhalid0053/olirm-papers-2");
  assert.equal(RESOURCE_SHARD_REPOS.p3, "abdullahkhalid0053/olirm-papers-3");
  assert.equal(RESOURCE_SHARD_REPOS.p4, "abdullahkhalid0053/olirm-papers-4");
  assert.equal(RESOURCE_SHARD_REPOS.p5, "abdullahkhalid0053/olirm-papers-5");
  assert.equal(RESOURCE_SHARD_REPOS.p6, "abdullahkhalid0053/olirm-papers-6");
  assert.equal(RESOURCE_SHARD_REPOS.p7, "abdullahkhalid0053/olirm-papers-7");
  assert.equal(RESOURCE_SHARD_REPOS.p8, "abdullahkhalid0053/olirm-papers-8");
  assert.equal(RESOURCE_SHARD_REPOS.p9, "abdullahkhalid0053/olirm-papers-9");

  const legRes = resolveResourceUpstream("/resources/pf-exams/sample.pdf");
  assert.equal(legRes.type, "legacy");
  assert.equal(legRes.url, "https://abdullahkhalid0053.github.io/Olirm/resources/pf-exams/sample.pdf");

  const p2Res = resolveResourceUpstream("/resources/p2/pf-exams/PF_FINAL_LAB_EXAM.pdf");
  assert.equal(p2Res.type, "shard");
  assert.equal(p2Res.url, "https://raw.githubusercontent.com/abdullahkhalid0053/olirm-papers-2/main/resources/pf-exams/PF_FINAL_LAB_EXAM.pdf");

  const p5Res = resolveResourceUpstream("/resources/p5/algo-exams/sample.pdf");
  assert.equal(p5Res.type, "shard");
  assert.equal(p5Res.url, "https://raw.githubusercontent.com/abdullahkhalid0053/olirm-papers-5/main/resources/algo-exams/sample.pdf");

  const p6Res = resolveResourceUpstream("/resources/p6/pf-exams/sample.pdf");
  assert.equal(p6Res.type, "shard");
  assert.equal(p6Res.url, "https://raw.githubusercontent.com/abdullahkhalid0053/olirm-papers-6/main/resources/pf-exams/sample.pdf");

  const p7Res = resolveResourceUpstream("/resources/p7/os-exams/sample.pdf");
  assert.equal(p7Res.type, "shard");
  assert.equal(p7Res.url, "https://raw.githubusercontent.com/abdullahkhalid0053/olirm-papers-7/main/resources/os-exams/sample.pdf");

  const p8Res = resolveResourceUpstream("/resources/p8/algo-exams/sample.pdf");
  assert.equal(p8Res.type, "shard");
  assert.equal(p8Res.url, "https://raw.githubusercontent.com/abdullahkhalid0053/olirm-papers-8/main/resources/algo-exams/sample.pdf");

  const p9Res = resolveResourceUpstream("/resources/p9/algo-exams/sample.pdf");
  assert.equal(p9Res.type, "shard");
  assert.equal(p9Res.url, "https://raw.githubusercontent.com/abdullahkhalid0053/olirm-papers-9/main/resources/algo-exams/sample.pdf");

  const p10Res = resolveResourceUpstream("/resources/p10/algo-exams/sample.pdf");
  assert.equal(p10Res.type, "shard");
  assert.equal(p10Res.url, "https://raw.githubusercontent.com/abdullahkhalid0053/olirm-papers-10/main/resources/algo-exams/sample.pdf");

  const p11Res = resolveResourceUpstream("/resources/p11/os-exams/sample.pdf");
  assert.equal(p11Res.type, "shard");
  assert.equal(p11Res.url, "https://raw.githubusercontent.com/abdullahkhalid0053/olirm-papers-11/main/resources/os-exams/sample.pdf");

  const p12Res = resolveResourceUpstream("/resources/p12/web-dev-exams/sample.pdf");
  assert.equal(p12Res.type, "shard");
  assert.equal(p12Res.url, "https://raw.githubusercontent.com/abdullahkhalid0053/olirm-papers-12/main/resources/web-dev-exams/sample.pdf");

  const manRes = resolveResourceUpstream("/resources/manifest.json");
  assert.equal(manRes.type, "manifest");
  assert.equal(manRes.url, "https://raw.githubusercontent.com/abdullahkhalid0053/Olirm/main/docs/resources/manifest.json");

  assert.equal(resolveResourceUpstream("/resources/p99/pf-exams/missing.pdf"), null, "Unknown shard must resolve to null (404)");
  const p99Http = await pagesW.fetch(new Request("https://olirm.pages.dev/resources/p99/test.pdf"), { ASSETS: mockAssets }, {});
  assert.equal(p99Http.status, 404, "Unknown resource shard must return 404");

  const travWaf = pCtx.__p.checkEdgeWaf(new Request("https://olirm.pages.dev/"), { pathname: "/resources/p2/%2e%2e/secret.pdf", search: "" });
  assert.equal(travWaf.blocked, true, "Path traversal on resource shard must be blocked by Edge WAF");
  assert.equal(travWaf.status, 403);
  assert.equal(resolveResourceUpstream("/resources/p2/../secret.pdf"), null, "Direct resolver call must reject '..' traversal");

  // Shard PDF response must set inline PDF headers & cache-control
  const origPFetch = pCtx.fetch;
  try {
    pCtx.fetch = async (u) => {
      assert.equal(String(u), "https://raw.githubusercontent.com/abdullahkhalid0053/olirm-papers-2/main/resources/pf-exams/test.pdf");
      return new Response("%PDF-1.4 mock", { status: 200, headers: { "Content-Type": "application/octet-stream" } });
    };
    const shardResp = await pagesW.fetch(new Request("https://olirm.pages.dev/resources/p2/pf-exams/test.pdf"), { ASSETS: mockAssets }, {});
    assert.equal(shardResp.status, 200);
    assert.equal(shardResp.headers.get("Content-Type"), "application/pdf");
    assert.equal(shardResp.headers.get("Content-Disposition"), "inline");
    assert.equal(shardResp.headers.get("Cache-Control"), "public, max-age=86400");
    assert.equal(shardResp.headers.get("X-Content-Type-Options"), "nosniff");

    // /resources/manifest.json must ignore 200 text/html SPA fallback from ASSETS and fall back to raw GitHub JSON
    const htmlAssets = { fetch: async () => new Response("<!doctype html>", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }) };
    pCtx.fetch = async (u) => {
      assert.equal(String(u), "https://raw.githubusercontent.com/abdullahkhalid0053/Olirm/main/docs/resources/manifest.json");
      return new Response('{"folders":[],"campuses":[]}', { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    };
    const manFallbackResp = await pagesW.fetch(new Request("https://olirm.pages.dev/resources/manifest.json"), { ASSETS: htmlAssets }, {});
    assert.equal(manFallbackResp.status, 200);
    assert.equal(manFallbackResp.headers.get("Content-Type"), "application/json; charset=utf-8");
    const manFallbackBody = await manFallbackResp.json();
    assert.ok(Array.isArray(manFallbackBody.folders), "Fallback manifest must return valid JSON");
  } finally {
    pCtx.fetch = origPFetch;
  }

  // Manifest integrity check
  const manifestObj = JSON.parse(fs.readFileSync(path.resolve("docs/resources/manifest.json"), "utf8"));
  assert.ok(Array.isArray(manifestObj.folders) && manifestObj.folders.length >= 102, "manifest.json must have folders");
  assert.ok(Array.isArray(manifestObj.campuses) && manifestObj.campuses.length === 6, "manifest.json must list 6 campuses");
  const validCampusIds = new Set(manifestObj.campuses.map((c) => c.id));
  const seenManifestPaths = new Set();
  const manifestPathRe = /^resources\/[A-Za-z0-9._()\-\/ %+]+\.pdf$/i;
  for (const folder of manifestObj.folders) {
    assert.ok(Array.isArray(folder.files), `Folder ${folder.id} must have files array`);
    for (const item of folder.files) {
      const cleaned = String(item.path || "").replace(/^\.\//, "");
      if (/^resources\/p(?:[2-9]|[1-9][0-9]+)\//.test(cleaned)) {
        assert.ok(manifestPathRe.test(cleaned), `New shard manifest path violates SIGNED_URL_PATH_RE: ${cleaned}`);
      }
      assert.ok(!seenManifestPaths.has(cleaned), `Duplicate manifest path: ${cleaned}`);
      seenManifestPaths.add(cleaned);
      assert.ok(Array.isArray(item.campuses) && item.campuses.length >= 1, `Missing campuses on ${cleaned}`);
      for (const cid of item.campuses) {
        assert.ok(validCampusIds.has(cid), `Invalid campus ${cid} on ${cleaned}`);
      }
    }
  }
}

// ===== Static Frontend Checks: Zero innerHTML & Zero Token/Secret Persistence in localStorage =====
{
  for (const f of ["docs/app-boot.js", "docs/app.js", "docs/olirm-ui.js", "docs/voice-app.html", "docs/index.html"]) {
    const txt = fs.readFileSync(path.resolve(f), "utf8");
    assert.ok(!/\.(innerHTML|outerHTML)\s*[+=]|insertAdjacentHTML/.test(txt), `${f} must not use innerHTML/outerHTML/insertAdjacentHTML`);
  }
  const bootJs = fs.readFileSync(path.resolve("docs/app-boot.js"), "utf8");
  assert.ok(!/nuvos_mobile_secret|nuvos_auth_token|olirm_csrf_token/.test(bootJs), "docs/app-boot.js must never touch or persist secret/auth tokens");
  const appJs = fs.readFileSync(path.resolve("docs/app.js"), "utf8");
  assert.ok(!/localStorage\.setItem\s*\(\s*["']nuvos_mobile_secret["']/.test(appJs), "docs/app.js must not persist nuvos_mobile_secret in localStorage");
  assert.ok(!/localStorage\.getItem\s*\(\s*["']nuvos_mobile_secret["']/.test(appJs), "docs/app.js must not read nuvos_mobile_secret from localStorage");
}

// ===== safeFetch: Cloudflare Workers redirect: "manual" + explicit 3xx block =====
{
  const seen = [];
  const origFetch = ctx.fetch;
  try {
    ctx.fetch = async (url, init) => {
      seen.push({ url: String(url), redirect: init && init.redirect });
      return new Response("ok", { status: 200 });
    };
    const okResp = await safeFetch("https://api.open-meteo.com/v1/forecast?latitude=31.5&longitude=74.3");
    assert.equal(okResp.status, 200);
    assert.equal(seen[0].redirect, "manual", "safeFetch must use redirect: manual for Cloudflare Workers compatibility");

    ctx.fetch = async (url, init) => {
      seen.push({ url: String(url), redirect: init && init.redirect });
      return new Response(null, { status: 302, headers: { Location: "https://127.0.0.1/secret" } });
    };
    let threw = false;
    try {
      await safeFetch("https://api.open-meteo.com/v1/forecast?latitude=31.5&longitude=74.3");
    } catch (e) {
      threw = /Blocked outbound redirect \(302\)/.test(String(e && e.message));
    }
    assert.equal(threw, true, "safeFetch must reject 3xx redirects to prevent SSRF bypass");
    assert.equal(seen[1].redirect, "manual");
  } finally {
    ctx.fetch = origFetch;
  }
}

// ===== publicUserShape is_admin, Admin Email Privacy, Admin 2FA UI & Local QR Matrix =====
{
  const admEnv = { ADMIN_EMAILS: "owner-admin@test.example" };
  const verifiedAdmin = publicUserShape({ id: "u1", login_id: "owner-admin@test.example", email: "owner-admin@test.example", provider: "google", role: "user", email_verified: 1 }, admEnv);
  assert.equal(verifiedAdmin.is_admin, true, "Verified ADMIN_EMAILS match must set is_admin=true");
  assert.ok(!JSON.stringify(verifiedAdmin).includes("ADMIN_EMAILS"), "Must never leak ADMIN_EMAILS key");

  const unverifiedAdmin = publicUserShape({ id: "u2", login_id: "owner-admin@test.example", email: "owner-admin@test.example", provider: "password", role: "user", email_verified: 0 }, admEnv);
  assert.equal(unverifiedAdmin.is_admin, false, "Unverified email must not get is_admin=true");

  const regularUser = publicUserShape({ id: "u3", login_id: "student@test.example", email: "student@test.example", provider: "google", role: "user", email_verified: 1 }, admEnv);
  assert.equal(regularUser.is_admin, false, "Non-admin user must have is_admin=false");

  const privateEmail = "abdullahkhalid4039" + "@gmail.com";
  for (const f of ["docs/app-boot.js", "docs/voice-app.html", "docs/app.js", "docs/index.html", "docs/olirm-ui.js"]) {
    const txt = fs.readFileSync(path.resolve(f), "utf8");
    assert.ok(!txt.toLowerCase().includes(privateEmail.toLowerCase()), `${f} must never expose the admin email address`);
  }

  const htmlSrc = fs.readFileSync(path.resolve("docs/voice-app.html"), "utf8");
  for (const id of ["admin2faSection", "admin2faSetupBtn", "admin2faQrCanvas", "admin2faEnableBtn", "admin2faRecoveryBox", "admin2faVerifyBox"]) {
    assert.ok(htmlSrc.includes(`id="${id}"`), `docs/voice-app.html must include #${id}`);
  }

  const appSrc = fs.readFileSync(path.resolve("docs/app.js"), "utf8");
  assert.ok(appSrc.includes("function buildLocalQrMatrix("), "docs/app.js must include local QR encoder");
  assert.ok(appSrc.includes("function renderLocalQrCanvas("), "docs/app.js must include local QR canvas renderer");
  assert.ok(appSrc.includes("async function loadAdmin2faStatus()"), "docs/app.js must include loadAdmin2faStatus");

  const fnStart = appSrc.indexOf("function buildLocalQrMatrix(text)");
  const fnEnd = appSrc.indexOf("\n    function renderLocalQrCanvas(", fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart, "Could not locate buildLocalQrMatrix source block");
  const qrCtx = vm.createContext({ TextEncoder, Uint8Array, Array, Math, Error, String });
  vm.runInContext(appSrc.slice(fnStart, fnEnd), qrCtx);
  const sampleUri = "otpauth://totp/Olirm:admin%40test.example?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Olirm&algorithm=SHA1&digits=6&period=30";
  const mat = qrCtx.buildLocalQrMatrix(sampleUri);
  assert.ok(Array.isArray(mat) && mat.length >= 21 && mat.length === mat[0].length, "QR matrix must be square and >= 21x21");
  const n = mat.length;
  // Verify 7x7 finder pattern corners (outer border dark, inner 3x3 dark)
  for (const [tr, tc] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    assert.equal(mat[tr][tc], 1);
    assert.equal(mat[tr + 6][tc + 6], 1);
    assert.equal(mat[tr + 3][tc + 3], 1);
    assert.equal(mat[tr + 1][tc + 1], 0);
  }

  // Boot-order TDZ regression: runAuthGate() runs before admin2fa DOM bindings, so they must use var (never const/let)
  const gatePos = appSrc.indexOf("runAuthGate();");
  assert.ok(gatePos > 0, "Could not locate runAuthGate() call in docs/app.js");
  const afterGate = appSrc.slice(gatePos);
  assert.ok(!/\b(?:const|let)\s+admin2fa\w*/.test(afterGate), "admin2fa* variables declared after runAuthGate() must use var to prevent TDZ ReferenceError on boot");
  const tdzCtx = vm.createContext({
    guestMode: false,
    currentUser: null,
    Boolean,
    document: { getElementById: () => ({ classList: { toggle() {} } }) },
  });
  const blockStart = appSrc.indexOf("var admin2faSection =");
  const blockEnd = appSrc.indexOf("    syncAdmin2faVisibility();", blockStart);
  assert.ok(blockStart > gatePos && blockEnd > blockStart, "Could not locate admin2fa hoisted block");
  vm.runInContext(
    "syncAdmin2faVisibility();\n" + appSrc.slice(blockStart, blockEnd),
    tdzCtx
  );

  // Right-rail Account icon visibility & Search Olirm click-bubble regression checks
  assert.ok(!/#railLogoutBtn\s*\{\s*display\s*:\s*none\s*!important/i.test(htmlSrc), "docs/voice-app.html must not hide #railLogoutBtn");
  assert.ok(htmlSrc.includes('id="railLogoutBtn"') && htmlSrc.includes("Account &amp; Devices"), "docs/voice-app.html must include visible Account & Devices button on right rail");
  assert.ok(appSrc.includes('cmdPaletteModal.addEventListener("click", (e) => e.stopPropagation())'), "docs/app.js must stop propagation on #cmdPaletteModal clicks");
  assert.ok(appSrc.includes('btn.addEventListener("click", (e) => {\r\n          e.stopPropagation();') || appSrc.includes('btn.addEventListener("click", (e) => {\n          e.stopPropagation();'), "docs/app.js must stop propagation on command palette item clicks");
}

// ===== Zero-Flicker Pre-Paint Boot & Instant Refresh Flow =====
{
  const bootSrc = fs.readFileSync(path.resolve("docs/app-boot.js"), "utf8");
  function runBootSim({ cookie = "", hash = "", storage = {} } = {}) {
    const docClasses = new Set();
    const bodyClasses = new Set();
    const metaAttrs = {};
    const docEl = {
      dataset: {},
      classList: {
        add: (c) => docClasses.add(c),
        remove: (c) => docClasses.delete(c),
        contains: (c) => docClasses.has(c),
      },
    };
    const body = {
      dataset: { theme: "light" },
      classList: {
        add: (c) => bodyClasses.add(c),
        remove: (c) => bodyClasses.delete(c),
        contains: (c) => bodyClasses.has(c),
      },
    };
    const store = { ...storage };
    const simCtx = vm.createContext({
      URLSearchParams,
      String,
      Boolean,
      JSON,
      window: { location: { hash } },
      document: {
        cookie,
        documentElement: docEl,
        body,
        querySelector: (sel) =>
          sel === 'meta[name="theme-color"]'
            ? { setAttribute: (k, v) => { metaAttrs[k] = v; } }
            : null,
      },
      localStorage: {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      },
    });
    vm.runInContext(bootSrc, simCtx, { filename: "app-boot.js" });
    return { docEl, body, docClasses, bodyClasses, metaAttrs };
  }

  // Logged-in user with cookie + cached theme -> boots straight into #appShell with exact theme
  const loggedIn = runBootSim({
    cookie: "olirm_csrf=sample_csrf_val",
    storage: {
      nuvos_auth_user: JSON.stringify({ id: "u123" }),
      olirm_prefs_u_u123: JSON.stringify({ design_theme: "mint" }),
    },
  });
  assert.equal(loggedIn.docEl.dataset.bootView, "app");
  assert.equal(loggedIn.body.dataset.theme, "mint");
  assert.equal(loggedIn.docClasses.has("boot-no-transition"), true);
  assert.equal(loggedIn.metaAttrs.content, "#88e224");

  // Guest user -> boots straight into #appShell with guest theme
  const guest = runBootSim({
    storage: {
      olirm_guest_mode: "1",
      olirm_prefs_guest: JSON.stringify({ design_theme: "sunset" }),
    },
  });
  assert.equal(guest.docEl.dataset.bootView, "app");
  assert.equal(guest.body.dataset.theme, "sunset");

  // Logged-out user -> boots straight into #authShell
  const loggedOut = runBootSim({});
  assert.equal(loggedOut.docEl.dataset.bootView, "auth");

  // Verification / reset links -> leave bootView unset so exact pane opens without flashing login
  const verify = runBootSim({ hash: "#verify_token=tok123", cookie: "olirm_csrf=sample" });
  assert.equal(verify.docEl.dataset.bootView, undefined);
  const reset = runBootSim({ hash: "#reset_token=rst123" });
  assert.equal(reset.docEl.dataset.bootView, undefined);

  // Auth error hash -> forces auth view even if stale cookie exists
  const authErr = runBootSim({ hash: "#auth_error=expired", cookie: "olirm_csrf=sample" });
  assert.equal(authErr.docEl.dataset.bootView, "auth");

  // Structural checks across voice-app.html, app.js, and sw.js
  const htmlSrc = fs.readFileSync(path.resolve("docs/voice-app.html"), "utf8");
  assert.ok(htmlSrc.includes('./app-boot.js?v=1'), "voice-app.html must load ./app-boot.js?v=1");
  assert.ok(htmlSrc.includes('./app.js?v=64'), "voice-app.html must load ./app.js?v=64");
  assert.ok(!htmlSrc.includes('id="resOpenBadge"'), "voice-app.html must not include removed #resOpenBadge");
  assert.ok(htmlSrc.includes('id="resCampusHead"'), "voice-app.html must include #resCampusHead");
  const bookChipPos = htmlSrc.indexOf('data-res-type="book"');
  const otherChipPos = htmlSrc.indexOf('data-res-type="other"');
  assert.ok(bookChipPos > 0 && otherChipPos > bookChipPos, "voice-app.html must place Books chip before Other chip");
  assert.ok(htmlSrc.includes('id="auroraTrailCanvas"'), "voice-app.html must include #auroraTrailCanvas");
  assert.ok(!htmlSrc.includes('resYearFilter'), "voice-app.html must not include removed resYearFilter dropdown");
  assert.ok(!htmlSrc.includes('All Years'), "voice-app.html must not include removed All Years option");
  assert.ok(htmlSrc.includes('data-res-type="other"'), "voice-app.html must include Other section filter chip");
  assert.ok(htmlSrc.includes("#panelAccount:not(.hidden)"), "voice-app.html must make #panelAccount scrollable");
  assert.ok(htmlSrc.includes('id="admin2faRegenBtn"'), "voice-app.html must include #admin2faRegenBtn");
  assert.ok(htmlSrc.includes('html[data-boot-view="app"]'), "voice-app.html must include pre-paint boot-view CSS");
  assert.ok(!/<script(?![^>]*src=)(?![^>]*type="application\/(?:json|ld\+json)")/i.test(htmlSrc), "voice-app.html must have zero inline executable scripts (CSP)");

  const appSrc = fs.readFileSync(path.resolve("docs/app.js"), "utf8");
  assert.ok(appSrc.includes("function hasLikelyCookieSession()"), "app.js must define hasLikelyCookieSession()");
  assert.ok(appSrc.includes("function clearBootViewLock()"), "app.js must define clearBootViewLock()");
  assert.ok(appSrc.includes("function expireClientCsrfCookies()"), "app.js must expire CSRF cookies on clearAuthSession()");
  const expireCsrfIdx = appSrc.indexOf("function expireClientCsrfCookies()");
  const expireCsrfBody = appSrc.slice(expireCsrfIdx, expireCsrfIdx + 600);
  assert.ok(expireCsrfBody.includes("olirm_csrf=; Path=/; Max-Age=0; SameSite=Lax"), "expireClientCsrfCookies must also expire non-Secure cookie");
  const resetIdx = appSrc.indexOf("function resetClientAccountState()");
  const resetEnd = appSrc.indexOf("function refreshPickerChips()", resetIdx);
  assert.ok(resetIdx > 0 && resetEnd > resetIdx);
  const resetBody = appSrc.slice(resetIdx, resetEnd);
  assert.ok(resetBody.includes("lastLoadedChats = []"), "resetClientAccountState must clear lastLoadedChats");
  assert.ok(resetBody.includes("activeDevicesList"), "resetClientAccountState must clear activeDevicesList");
  assert.ok(resetBody.includes("chatThreadTitle"), "resetClientAccountState must reset chatThreadTitle");
  assert.ok(resetBody.includes("DRAFTS_STORAGE_KEY"), "resetClientAccountState must remove DRAFTS_STORAGE_KEY");
  assert.ok(resetBody.includes("olirm_prefs_"), "resetClientAccountState must remove scoped olirm_prefs_ key");
  assert.ok(resetBody.includes("olirm_prefs_u_"), "resetClientAccountState must remove olirm_prefs_u_ key");
  assert.ok(resetBody.includes("loginPasswordInput"), "resetClientAccountState must clear password inputs");
  assert.ok(resetBody.includes("loginIdInput"), "resetClientAccountState must clear loginIdInput");
  assert.ok(resetBody.includes("paperAiInput"), "resetClientAccountState must clear paperAiInput");
  assert.ok(!appSrc.includes("setTimeout(() => applyDeepLinkFromHash(), 350)"), "app.js must not delay deep-link restore by 350ms");
  assert.ok(appSrc.includes('raw.includes("verify_token")'), "applyDeepLinkFromHash must skip verify_token links");

  // TDZ regression check: runAuthGate() must run after all top-level bindings it reaches are initialized
  const appLines = appSrc.split(/\r?\n/);
  const runAuthCallLine = appLines.findIndex((l) => /^    runAuthGate\(\);\s*$/.test(l));
  const deepLinkCallLine = appLines.findIndex((l) => /^    applyDeepLinkFromHash\(\);\s*$/.test(l));
  assert.ok(runAuthCallLine > 0 && deepLinkCallLine > runAuthCallLine, "runAuthGate() must execute before applyDeepLinkFromHash()");
  for (const sym of ["var admin2faSection", "const chatBulkToggleBtn", "const resFilterBar", "const bmBulkToggleBtn", "function syncDeepLinkHash()"]) {
    const symLine = appLines.findIndex((l) => l.includes(sym));
    assert.ok(symLine > 0 && symLine < runAuthCallLine, `${sym} must be initialized before runAuthGate() runs (TDZ guard)`);
  }
  const beforeRunAuth = appLines.slice(0, runAuthCallLine + 1).join("\n");
  for (let i = runAuthCallLine + 1; i < appLines.length; i++) {
    const m = appLines[i].match(/^\s{2,4}(?:const|let)\s+([A-Za-z0-9_$]+)\s*=/);
    if (m) {
      assert.ok(!new RegExp(`\\b${m[1]}\\b`).test(beforeRunAuth), `top-level binding ${m[1]} (line ${i + 1}) must not be referenced before runAuthGate() (line ${runAuthCallLine + 1})`);
    }
  }
  const runAuthIdx = appSrc.indexOf("function runAuthGate()");
  const pageshowIdx = appSrc.indexOf('window.addEventListener("pageshow"', runAuthIdx);
  assert.ok(runAuthIdx > 0 && pageshowIdx > runAuthIdx);
  const runAuthBody = appSrc.slice(runAuthIdx, pageshowIdx);
  assert.ok(!runAuthBody.includes("loadOAuthProviders"), "runAuthGate must not eagerly call loadOAuthProviders when already signed in");

  assert.ok(appSrc.includes('/api/admin/2fa/recovery-codes/regenerate'), "app.js must wire recovery code regeneration endpoint");
  assert.ok(appSrc.includes("lastRenderedMascotKey"), "app.js must redraw mascot immediately on theme/mode change while drawer is open");
  assert.ok(appSrc.includes("lastRenderedAmbientTheme"), "app.js must redraw ambient canvas immediately on theme change while drawer is open");
  const swSrc = fs.readFileSync(path.resolve("docs/sw.js"), "utf8");
  assert.ok(swSrc.includes('olirm-shell-v68'), "sw.js must bump CACHE_NAME to olirm-shell-v68");
  assert.ok(swSrc.includes('./app-boot.js?v=1'), "sw.js must precache ./app-boot.js?v=1");
  assert.ok(swSrc.includes('./app.js?v=64'), "sw.js must precache ./app.js?v=64");
  assert.ok(swSrc.includes("isVersionedJs"), "sw.js must serve versioned JS cache-first");
  assert.ok(appSrc.includes("let resourcesLoadFailed = false;"), "app.js must track resourcesLoadFailed state");
  assert.ok(appSrc.includes("Could not load past papers right now."), "app.js must show retryable error text on manifest fetch failure");
  assert.ok(appSrc.includes('retryBtn.textContent = "Retry";'), "app.js must render Retry button via safe DOM APIs");

  // Aurora subtle theme-colored cursor/touch trail structural checks
  assert.ok(appSrc.includes("initAuroraCursorTrail"), "app.js must define initAuroraCursorTrail()");
  assert.ok(appSrc.includes("AURORA_TRAIL_PALETTES"), "app.js must define AURORA_TRAIL_PALETTES");
  assert.ok(appSrc.includes("glowCanvas"), "aurora trail must use offscreen glowCanvas buffer");
  const auroraFnIdx = appSrc.indexOf("function initAuroraCursorTrail()");
  const auroraEndIdx = appSrc.indexOf("setupVoiceCallerHoldButtons", auroraFnIdx);
  const auroraFnSrc = appSrc.slice(auroraFnIdx, auroraEndIdx);
  assert.ok(auroraFnSrc.includes('"source-over"'), "aurora trail must use source-over blend for soft theme color");
  assert.ok(!auroraFnSrc.includes('"lighter"'), "aurora trail must not use additive lighter lightning blend");
  for (const th of ["light", "sunset", "mint", "aurora", "pink", "ocean"]) {
    assert.ok(new RegExp(`\\b${th}:\\s*\\{\\s*core:`).test(appSrc), `AURORA_TRAIL_PALETTES missing theme: ${th}`);
  }

  // Past papers mutually exclusive sections & filtered campus/course counts
  assert.ok(!appSrc.includes("resYearFilter"), "app.js must not reference removed resYearFilter");
  assert.ok(!appSrc.includes("All Years"), "app.js must not include removed All Years option");
  assert.ok(appSrc.includes("function classifyPaperCategory("), "app.js must define classifyPaperCategory()");
  const countCampusIdx = appSrc.indexOf("function countCampusPapers(");
  const countCampusBody = appSrc.slice(countCampusIdx, countCampusIdx + 400);
  assert.ok(countCampusBody.includes("matchesResourceFilters("), "countCampusPapers must filter counts by active section");
  const manifestData = JSON.parse(fs.readFileSync(path.resolve("docs/resources/manifest.json"), "utf8"));
  const validCats = new Set(["mid", "final", "quiz", "lab", "solution", "book", "other"]);
  const catCounts = { mid: 0, final: 0, quiz: 0, lab: 0, solution: 0, book: 0, other: 0 };
  let totalManifestFiles = 0;
  for (const folder of manifestData.folders || []) {
    for (const item of folder.files || []) {
      totalManifestFiles += 1;
      assert.ok(validCats.has(item.category), `manifest file missing valid exclusive category: ${item.title || item.file} (${item.category})`);
      catCounts[item.category] += 1;
    }
  }
  const sumCatCounts = Object.values(catCounts).reduce((a, b) => a + b, 0);
  assert.equal(sumCatCounts, totalManifestFiles, "manifest category counts must partition all entries exactly");
  assert.ok(totalManifestFiles > 0, "manifest.json must contain past paper entries");
  assert.ok(catCounts.book >= 35, `manifest.json must contain open-access book entries (>=35), got ${catCounts.book}`);
  const pfFolder = (manifestData.folders || []).find((fl) => fl.id === "pf-exams");
  const pfLabFolder = (manifestData.folders || []).find((fl) => fl.id === "pf-lab-exams");
  assert.ok(pfFolder && pfFolder.name === "Programming Fundamentals", "pf-exams must be named Programming Fundamentals");
  assert.ok(!(pfFolder.files || []).some((it) => it.category === "lab"), "pf-exams must not contain lab-category papers");
  assert.ok(pfLabFolder && pfLabFolder.name === "Programming Fundamentals Lab" && (pfLabFolder.files || []).length > 0, "pf-lab-exams must exist as Programming Fundamentals Lab");
  const seenFolderNames = new Set();
  for (const fl of manifestData.folders || []) {
    assert.ok(!/\b(?:past\s+papers?|exams?)\b/i.test(String(fl.name || "")), `folder name must not contain Past Papers/Exams: ${fl.name}`);
    assert.ok(!seenFolderNames.has(fl.name), `duplicate folder name: ${fl.name}`);
    seenFolderNames.add(fl.name);
  }
  assert.ok(appSrc.includes("function updateResourceLocationUi()"), "app.js must define updateResourceLocationUi()");
  const locFnIdx = appSrc.indexOf("function updateResourceLocationUi()");
  const locFnBody = appSrc.slice(locFnIdx, locFnIdx + 1200);
  assert.ok(locFnBody.includes("resCampusTitle.textContent = campus.name;"), "updateResourceLocationUi must show only the campus name in #resCampusTitle");
  assert.ok(locFnBody.includes("resFolderTitle.textContent"), "updateResourceLocationUi must dynamically update resFolderTitle.textContent");
}

// ===== Cold-Start Batched Schema Init, Single-Flight Concurrency, Retry & Real SQLite Migration Tests =====
{
  const sqliteMod = await import("node:sqlite").catch(() => null);
  const resetSchemaState = ctx.__resetSecuritySchemaState;
  const getSchemaState = ctx.__getSecuritySchemaState;

  if (sqliteMod && sqliteMod.DatabaseSync) {
    const { DatabaseSync } = sqliteMod;
    function makeSqliteD1Adapter(sqliteDb, opts = {}) {
      const delayMs = opts.delayMs || 0;
      const stats = { batchCalls: 0, prepareCalls: 0, alterStatements: 0, schemaBatchCalls: 0 };
      const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
      const execOne = (sql, params) => {
        const trimmed = sql.trim();
        if (/^ALTER TABLE/i.test(trimmed)) stats.alterStatements++;
        if (/^SELECT|^PRAGMA/i.test(trimmed)) {
          const stmt = sqliteDb.prepare(sql);
          const rows = params.length ? stmt.all(...params) : stmt.all();
          return { success: true, results: rows };
        }
        const stmt = sqliteDb.prepare(sql);
        const info = params.length ? stmt.run(...params) : stmt.run();
        return { success: true, results: [], meta: { changes: Number(info?.changes || 0) } };
      };
      const makeStmt = (sql, params = []) => ({
        sql,
        params,
        bind(...args) {
          return makeStmt(sql, args);
        },
        async run() {
          stats.prepareCalls++;
          if (opts.onQuery) opts.onQuery(sql, stats);
          await sleep(delayMs);
          return execOne(sql, params);
        },
        async all() {
          stats.prepareCalls++;
          if (opts.onQuery) opts.onQuery(sql, stats);
          await sleep(delayMs);
          return execOne(sql, params);
        },
        async first() {
          const res = await this.all();
          return res.results && res.results.length ? res.results[0] : null;
        },
      });
      return {
        stats,
        prepare(sql) {
          return makeStmt(sql);
        },
        async batch(stmts) {
          stats.batchCalls++;
          const isSchemaBatch = stmts.some((s) =>
            /CREATE TABLE IF NOT EXISTS security_events|PRAGMA table_info\(|^ALTER TABLE /i.test(String(s?.sql || "").trim())
          );
          if (isSchemaBatch) stats.schemaBatchCalls++;
          if (opts.onBatch) opts.onBatch(stmts, stats);
          await sleep(delayMs);
          return stmts.map((s) => execOne(s.sql, s.params || []));
        },
      };
    }

    const getTableNames = (db) =>
      new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
    const getIndexNames = (db) =>
      new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((r) => r.name));
    const getColumnNames = (db, table) =>
      new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name));

    // Test 1: Empty non-production SQLite DB
    {
      const emptyDb = new DatabaseSync(":memory:");
      const adapter = makeSqliteD1Adapter(emptyDb);
      resetSchemaState();
      await ensureSecuritySchema({ DB: adapter });
      assert.equal(getSchemaState().ready, true, "empty DB schema init must mark ready=true");
      const tables = getTableNames(emptyDb);
      for (const t of [
        "security_events",
        "password_reset_tokens",
        "chat_conversations",
        "chat_messages",
        "user_preferences",
        "security_events_archive",
        "admin_stats_mv",
        "email_verification_tokens",
        "admin_totp",
        "ai_usage_budget",
      ]) {
        assert.ok(tables.has(t), `empty DB must create table ${t}`);
      }
      assert.ok(getIndexNames(emptyDb).has("idx_email_verif_user_id"), "empty DB must create idx_email_verif_user_id");
      assert.equal(adapter.stats.alterStatements, 3, "empty DB without base users/sessions must only add the 3 security_events audit columns");
      for (const c of ["seq", "prev_hash", "entry_hash"]) {
        assert.ok(getColumnNames(emptyDb, "security_events").has(c), `security_events must gain column ${c}`);
      }

      emptyDb.exec(`
        CREATE TABLE users (id TEXT PRIMARY KEY, login_id TEXT UNIQUE NOT NULL);
        CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
      `);
      resetSchemaState();
      await ensureSecuritySchema({ DB: adapter });
      const userCols = getColumnNames(emptyDb, "users");
      const sessCols = getColumnNames(emptyDb, "sessions");
      for (const c of ["role", "email_verified", "email_verification_required"]) {
        assert.ok(userCols.has(c), `users must gain column ${c}`);
      }
      for (const c of ["user_agent", "country", "ip_hash", "device_label", "last_seen_at", "mfa_verified_at"]) {
        assert.ok(sessCols.has(c), `sessions must gain column ${c}`);
      }
      emptyDb.close();
    }

    // Test 2: Existing legacy SQLite DB (missing newer columns, existing data intact, next cold start does 0 alters & 2 batches)
    {
      const legacyDb = new DatabaseSync(":memory:");
      legacyDb.exec(`
        CREATE TABLE users (id TEXT PRIMARY KEY, login_id TEXT UNIQUE NOT NULL, email TEXT, full_name TEXT, provider TEXT DEFAULT 'google', created_at INTEGER NOT NULL);
        CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
        CREATE TABLE security_events (id TEXT PRIMARY KEY, user_id TEXT, login_id TEXT, event_type TEXT NOT NULL, severity TEXT NOT NULL, ip_hash TEXT, country TEXT, user_agent TEXT, details TEXT, created_at INTEGER NOT NULL);
        CREATE TABLE admin_totp (user_id TEXT PRIMARY KEY, secret_enc TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 0, recovery_codes_json TEXT, last_step INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
        CREATE TABLE ai_usage_budget (period_key TEXT PRIMARY KEY, request_count INTEGER NOT NULL DEFAULT 0, estimated_cost_microusd INTEGER NOT NULL DEFAULT 0, warn_sent INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
        INSERT INTO users (id, login_id, email, full_name, provider, created_at) VALUES ('u-legacy', 'admin@example.com', 'admin@example.com', 'Admin', 'google', 1700000000000);
        INSERT INTO admin_totp (user_id, secret_enc, enabled, recovery_codes_json, last_step, created_at, updated_at) VALUES ('u-legacy', 'enc:v1:sample', 1, '["hash1"]', 0, 1700000000000, 1700000000000);
      `);
      const adapter1 = makeSqliteD1Adapter(legacyDb);
      resetSchemaState();
      await ensureSecuritySchema({ DB: adapter1 });
      assert.equal(getSchemaState().ready, true);
      assert.ok(getColumnNames(legacyDb, "users").has("email_verified"));
      assert.ok(getColumnNames(legacyDb, "sessions").has("mfa_verified_at"));
      assert.ok(getColumnNames(legacyDb, "security_events").has("entry_hash"));
      assert.ok(getColumnNames(legacyDb, "admin_totp").has("pending_secret_enc"));
      assert.ok(getColumnNames(legacyDb, "ai_usage_budget").has("last_accepted_nonce"));
      const keptUser = legacyDb.prepare("SELECT id, email FROM users WHERE id = 'u-legacy'").get();
      assert.equal(keptUser.email, "admin@example.com", "legacy user row must remain intact");
      const keptTotp = legacyDb.prepare("SELECT enabled, secret_enc FROM admin_totp WHERE user_id = 'u-legacy'").get();
      assert.equal(keptTotp.enabled, 1, "legacy admin_totp row must remain intact");

      const adapter2 = makeSqliteD1Adapter(legacyDb);
      resetSchemaState();
      await ensureSecuritySchema({ DB: adapter2 });
      assert.equal(adapter2.stats.schemaBatchCalls, 2, "up-to-date cold start must use exactly 2 schema batch calls");
      assert.equal(adapter2.stats.alterStatements, 0, "up-to-date cold start must run 0 ALTER TABLE statements");
      legacyDb.close();
    }

    // Test 3: Failed schema setup leaves ready=false, clears in-flight promise, and retries cleanly on next call
    {
      const retryDb = new DatabaseSync(":memory:");
      let failFirst = true;
      const adapter = makeSqliteD1Adapter(retryDb, {
        onBatch() {
          if (failFirst) {
            failFirst = false;
            throw new Error("transient D1 overload");
          }
        },
      });
      resetSchemaState();
      await ensureSecuritySchema({ DB: adapter });
      assert.equal(getSchemaState().ready, false, "failed schema init must NOT mark ready=true");
      assert.equal(getSchemaState().inFlight, false, "failed schema init must clear in-flight promise");

      await ensureSecuritySchema({ DB: adapter });
      assert.equal(getSchemaState().ready, true, "next call after failed schema init must retry and succeed");
      assert.ok(getTableNames(retryDb).has("admin_totp"), "retry must actually create tables");
      retryDb.close();
    }

    // Test 4: Concurrent cold-start authenticated /api/auth/sessions + /api/admin/2fa/status with 300ms/round-trip D1
    {
      const coldDb = new DatabaseSync(":memory:");
      const now = Date.now();
      const rawToken = "cold-start-test-session-token-1234567890";
      const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawToken));
      const tokenHash = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");
      coldDb.exec(`
        CREATE TABLE users (id TEXT PRIMARY KEY, login_id TEXT UNIQUE NOT NULL, email TEXT, full_name TEXT, provider TEXT DEFAULT 'google', role TEXT DEFAULT 'admin', email_verified INTEGER DEFAULT 1, email_verification_required INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
        CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, user_agent TEXT DEFAULT '', country TEXT DEFAULT '', ip_hash TEXT DEFAULT '', device_label TEXT DEFAULT '', last_seen_at INTEGER, mfa_verified_at INTEGER);
      `);
      const tmpAdapter = makeSqliteD1Adapter(coldDb);
      resetSchemaState();
      await ensureSecuritySchema({ DB: tmpAdapter });
      coldDb.prepare("INSERT INTO users (id, login_id, email, full_name, provider, role, email_verified, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run("u-admin", "admin-test@example.com", "admin-test@example.com", "Admin Test", "google", "admin", 1, now - 10000);
      coldDb.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at, device_label, last_seen_at, mfa_verified_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(tokenHash, "u-admin", now + 3600000, now - 10000, "Chrome Desktop", now - 1000, now - 5000);
      coldDb.prepare("INSERT INTO admin_totp (user_id, secret_enc, enabled, recovery_codes_json, last_step, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run("u-admin", "enc:v1:sample", 1, '["h1","h2"]', 0, now - 10000, now - 10000);

      const slowAdapter = makeSqliteD1Adapter(coldDb, { delayMs: 300 });
      const env = {
        DB: slowAdapter,
        ADMIN_EMAILS: "admin-test@example.com",
        REQUIRE_ADMIN_2FA: "1",
        DATA_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef",
        CSRF_SECRET: "test-csrf-secret-value-1234567890",
      };
      resetSchemaState();
      const start = Date.now();
      const [sessResp, twoFaResp] = await Promise.all([
        handleListSessions(
          new Request("https://olirm.pages.dev/api/auth/sessions", {
            headers: { Cookie: `olirm_session=${rawToken}` },
          }),
          env
        ),
        handleAdmin2faStatus(
          new Request("https://olirm.pages.dev/api/admin/2fa/status", {
            headers: { Cookie: `olirm_session=${rawToken}` },
          }),
          env
        ),
      ]);
      const elapsedMs = Date.now() - start;
      assert.equal(sessResp.status, 200, `cold-start /api/auth/sessions must return 200, got ${sessResp.status}`);
      assert.equal(twoFaResp.status, 200, `cold-start /api/admin/2fa/status must return 200, got ${twoFaResp.status}`);
      const sessJson = await sessResp.json();
      const twoFaJson = await twoFaResp.json();
      assert.equal(sessJson.ok, true);
      assert.equal(twoFaJson.ok, true);
      assert.equal(twoFaJson.enabled, true);
      assert.equal(slowAdapter.stats.schemaBatchCalls, 2, "concurrent cold-start requests must share single-flight init (2 schema batch calls total)");
      assert.ok(elapsedMs < 2500, `concurrent cold-start requests with 300ms/RTT must finish <2500ms, took ${elapsedMs}ms`);
      coldDb.close();
    }
  } else {
    // Node 20 fallback (node:sqlite requires Node 22.5+): verify batching, single-flight concurrency, and retry with mock D1
    let schemaBatchCalls = 0;
    let alterCalls = 0;
    let failFirst = true;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const mockSchemaCols = {
      users: ["id", "login_id", "username", "role", "email_verified", "email_verification_required"],
      sessions: ["token_hash", "user_id", "user_agent", "country", "ip_hash", "device_label", "last_seen_at", "mfa_verified_at"],
      security_events: ["id", "seq", "prev_hash", "entry_hash"],
      admin_totp: ["user_id", "pending_secret_enc"],
      ai_usage_budget: ["period_key", "last_accepted_nonce"],
    };
    const makeMockDb = (delayMs = 0) => ({
      prepare(sql) {
        return {
          sql,
          bind() { return this; },
          async run() { return { success: true, results: [] }; },
          async all() { return { success: true, results: [] }; },
          async first() { return null; },
        };
      },
      async batch(stmts) {
        schemaBatchCalls++;
        if (failFirst) { failFirst = false; throw new Error("transient D1 overload"); }
        await sleep(delayMs);
        return stmts.map((s) => {
          const pm = String(s.sql || "").match(/^PRAGMA table_info\((\w+)\)/i);
          if (pm) return { success: true, results: (mockSchemaCols[pm[1]] || []).map((name) => ({ name })) };
          if (/^ALTER TABLE/i.test(String(s.sql || ""))) alterCalls++;
          return { success: true, results: [] };
        });
      },
    });
    resetSchemaState();
    await ensureSecuritySchema({ DB: makeMockDb(0) });
    assert.equal(getSchemaState().ready, false, "failed schema init must NOT mark ready=true (mock)");
    assert.equal(getSchemaState().inFlight, false, "failed schema init must clear in-flight promise (mock)");

    schemaBatchCalls = 0;
    const slowMock = makeMockDb(300);
    const t0 = Date.now();
    await Promise.all([ensureSecuritySchema({ DB: slowMock }), ensureSecuritySchema({ DB: slowMock })]);
    const elapsed = Date.now() - t0;
    assert.equal(getSchemaState().ready, true, "retry must mark ready=true (mock)");
    assert.equal(schemaBatchCalls, 2, "concurrent cold start must share 2 batch calls (mock)");
    assert.equal(alterCalls, 0, "up-to-date schema must execute 0 alters (mock)");
    assert.ok(elapsed < 1500, `concurrent 300ms/RTT mock init must finish <1500ms, took ${elapsed}ms`);
  }
}

// ===== Language Detection & Strict English vs Roman Urdu Prompt Tests (Offline, Mocked fetch) =====
{
  assert.equal(detectUserLanguageScript("Explain binary search time complexity briefly."), "en");
  assert.equal(detectUserLanguageScript("pls explane binnary serch time complexty"), "en");
  assert.equal(detectUserLanguageScript("me no understand recursion function call self how stop"), "en");
  assert.equal(detectUserLanguageScript("What is the par value of a bond?"), "en");
  assert.equal(detectUserLanguageScript("binary search ki time complexity samjhao bhai"), "roman_ur");
  assert.equal(detectUserLanguageScript("yaar mujhe binary search batao"), "roman_ur");
  assert.equal(detectUserLanguageScript("ye function ka output aur error kya hai"), "roman_ur");
  assert.equal(detectUserLanguageScript("بائنری سرچ کی ٹائم کمپلیکسٹی کیا ہے؟"), "ur");

  const enDir = buildLanguageDirective("Explain binary search time complexity briefly.");
  assert.ok(enDir.includes("STRICTLY in clear, natural English"), "English directive must strictly demand English");
  assert.ok(!enDir.includes("Keep Roman Urdu natural and clear"), "English directive must not prime Roman Urdu");

  const ruDir = buildLanguageDirective("binary search ki time complexity samjhao bhai");
  assert.ok(ruDir.includes("STRICTLY in clear, natural Roman Urdu"), "Roman Urdu directive must demand Roman Urdu");
  assert.ok(ruDir.includes("Latin letters only"), "Roman Urdu directive must forbid Urdu script");

  const urDir = buildLanguageDirective("بائنری سرچ کی ٹائم کمپلیکسٹی کیا ہے؟");
  assert.ok(urDir.includes("Pakistani Urdu script"), "Urdu script directive must demand Urdu script");

  // Voice prompt rule 01 explicitly locks to CURRENT message language
  const pubPrompt = buildPublicPrompt({}, null, [], "assistant", { isGuest: true });
  assert.ok(pubPrompt.includes("Never reply in Roman Urdu or Urdu when the student's current message is in English"));

  // Mock fetch to capture outgoing Gemini systemInstruction without any real network/quota usage
  const origFetch = ctx.fetch;
  const capturedSystemPrompts = [];
  ctx.fetch = async (url, init) => {
    const u = String(url || "");
    if (u.includes("generativelanguage.googleapis.com")) {
      const payload = JSON.parse(String((init && init.body) || "{}"));
      const sysText = payload?.systemInstruction?.parts?.[0]?.text || "";
      capturedSystemPrompts.push({ url: u, systemPrompt: sysText, userPrompt: payload?.contents?.[0]?.parts?.[0]?.text || "" });
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Binary search runs in O(log n) time because it halves the sorted search range each step." }] } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (u.includes("en.wikipedia.org/w/api.php") && u.includes("list=search")) {
      return new Response(JSON.stringify({ query: { search: [{ title: "Binary search" }] } }), { status: 200 });
    }
    if (u.includes("en.wikipedia.org/w/api.php") && u.includes("prop=extracts")) {
      return new Response(
        JSON.stringify({ query: { pages: { 1: { extract: "Binary search has O(log n) worst-case time complexity." } } } }),
        { status: 200 }
      );
    }
    if (u.includes("api.duckduckgo.com")) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    throw new Error("Unexpected mocked fetch URL: " + u);
  };
  try {
    const budgetMap = new Map();
    const mockBudgetDb = {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                if (/INSERT INTO ai_usage_budget/i.test(sql)) {
                  const key = args[0];
                  const nonce = args[4];
                  const prev = budgetMap.get(key) || { request_count: 0, estimated_cost_microusd: 0, warn_sent: 0 };
                  const next = {
                    request_count: prev.request_count + 1,
                    estimated_cost_microusd: prev.estimated_cost_microusd + Number(args[1] || 0),
                    warn_sent: prev.warn_sent,
                    last_accepted_nonce: nonce,
                  };
                  budgetMap.set(key, next);
                  return next;
                }
                if (/INSERT INTO rate_limits/i.test(sql)) {
                  return { hit_count: 1, reset_at: Date.now() + 60000 };
                }
                return null;
              },
              async all() { return { success: true, results: [] }; },
              async run() { return { success: true, results: [], meta: { changes: 1 } }; },
            };
          },
          async first() { return null; },
          async all() { return { success: true, results: [] }; },
          async run() { return { success: true, results: [], meta: { changes: 1 } }; },
        };
      },
      async batch(stmts) {
        return stmts.map(() => ({ success: true, results: [] }));
      },
    };
    const fakeEnv = {
      GEMINI_API_KEY: "fake-offline-test-key",
      DB: mockBudgetDb,
      GEMINI_DAILY_GLOBAL_LIMIT: "1000",
      GEMINI_DAILY_PER_IP_LIMIT: "1000",
      GEMINI_DAILY_SPEND_CAP_USD: "100",
      GEMINI_MONTHLY_SPEND_CAP_USD: "1000",
    };

    // 1. handlePaperAiAsk with English question + prior Roman Urdu history -> strict English directive & no irrelevant FAST overview
    capturedSystemPrompts.length = 0;
    const enPaperReq = new Request("https://olirm.pages.dev/api/papers/ask", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://olirm.pages.dev",
        "X-Olirm-Guest": "1",
        "CF-Connecting-IP": "203.0.113.10",
      },
      body: JSON.stringify({
        question: "Explain binary search time complexity briefly.",
        history: [
          { role: "user", content: "bhai mujhe array samjha do" },
          { role: "assistant", content: "Array ek contiguous memory structure hai." },
        ],
      }),
    });
    const enPaperRes = await handlePaperAiAsk(enPaperReq, fakeEnv);
    assert.equal(enPaperRes.status, 200);
    assert.ok(capturedSystemPrompts.length >= 1, "handlePaperAiAsk must invoke mocked Gemini");
    assert.ok(capturedSystemPrompts[0].systemPrompt.includes("STRICTLY in clear, natural English"), "Paper AI English request must send strict English directive even after Roman Urdu history");
    assert.ok(!capturedSystemPrompts[0].systemPrompt.includes("Keep Roman Urdu natural and clear"), "Paper AI must remove static Roman Urdu priming");
    assert.ok(!capturedSystemPrompts[0].userPrompt.includes("VERIFIED PAST PAPER / COURSE CONTEXT"), "Generic unscoped CS question must not inject irrelevant FAST overview JSON");

    // 2. handlePaperAiAsk with Roman Urdu question -> strict Roman Urdu directive
    capturedSystemPrompts.length = 0;
    const ruPaperReq = new Request("https://olirm.pages.dev/api/papers/ask", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://olirm.pages.dev",
        "X-Olirm-Guest": "1",
        "CF-Connecting-IP": "203.0.113.11",
      },
      body: JSON.stringify({ question: "binary search ki time complexity samjhao bhai" }),
    });
    const ruPaperRes = await handlePaperAiAsk(ruPaperReq, fakeEnv);
    assert.equal(ruPaperRes.status, 200);
    assert.ok(capturedSystemPrompts[0].systemPrompt.includes("STRICTLY in clear, natural Roman Urdu"), "Paper AI Roman Urdu request must send strict Roman Urdu directive");

    // 3. handlePaperAiAsk with Urdu script question -> strict Urdu script directive
    capturedSystemPrompts.length = 0;
    const urPaperReq = new Request("https://olirm.pages.dev/api/papers/ask", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://olirm.pages.dev",
        "X-Olirm-Guest": "1",
        "CF-Connecting-IP": "203.0.113.12",
      },
      body: JSON.stringify({ question: "بائنری سرچ کی ٹائم کمپلیکسٹی کیا ہے؟" }),
    });
    const urPaperRes = await handlePaperAiAsk(urPaperReq, fakeEnv);
    assert.equal(urPaperRes.status, 200);
    assert.ok(capturedSystemPrompts[0].systemPrompt.includes("Pakistani Urdu script"), "Paper AI Urdu script request must send strict Urdu script directive");

    // 4. lookupLiveInfo with English vs Roman Urdu query
    capturedSystemPrompts.length = 0;
    const liveEn = await lookupLiveInfo("Explain binary search time complexity briefly.", fakeEnv, {});
    assert.equal(liveEn.ok, true);
    assert.ok(capturedSystemPrompts[0].systemPrompt.includes("STRICTLY in clear, natural English"), "lookupLiveInfo English query must send strict English directive");

    capturedSystemPrompts.length = 0;
    const liveRu = await lookupLiveInfo("binary search ki time complexity samjhao bhai", fakeEnv, {});
    assert.equal(liveRu.ok, true);
    assert.ok(capturedSystemPrompts[0].systemPrompt.includes("STRICTLY in clear, natural Roman Urdu"), "lookupLiveInfo Roman Urdu query must send strict Roman Urdu directive");
  } finally {
    ctx.fetch = origFetch;
  }
}

// ===== Explicit Language Overrides, Code-Block Stripping & Quota-Counted Single Rewrite Guard =====
{
  assert.equal(detectUserLanguageScript("Explain polymorphism in Roman Urdu"), "roman_ur");
  assert.equal(detectUserLanguageScript("Explain 'karo' vs 'karna' in English"), "en");

  const observedBuggyReply =
    "Binary search ki time complexity **O(log n)** hoti hai. Isay samajhne ka aasaan tareeqa yeh hai ke har step par array half ho jata hai.";
  assert.equal(looksLikeRomanUrdu(observedBuggyReply), true, "Observed Roman Urdu reply must be flagged");

  const cleanEnglishWithCode = [
    "Binary search runs in **O(log n)** time because it halves the search range at each step.",
    "```cpp",
    "// Roman Urdu comment inside code must NOT trigger false positive: kya hai hota",
    "int binarySearch(int a[], int n, int target) { return -1; }",
    "```",
  ].join("\n");
  assert.equal(looksLikeRomanUrdu(cleanEnglishWithCode), false, "English prose with code block must NOT be flagged");

  const englishRewrite =
    "Binary search has **O(log n)** time complexity because each comparison cuts the remaining search interval in half.";
  const origFetch = ctx.fetch;
  const mockSchemaCols = {
    users: ["id", "login_id", "role", "email_verified", "email_verification_required"],
    sessions: ["token_hash", "user_id", "user_agent", "country", "ip_hash", "device_label", "last_seen_at", "mfa_verified_at"],
    security_events: ["id", "seq", "prev_hash", "entry_hash"],
    admin_totp: ["user_id", "pending_secret_enc"],
    ai_usage_budget: ["period_key", "last_accepted_nonce"],
  };
  function makePaperAiMockDb({ rejectSecondBudget = false, rejectSecondGuestDaily = false } = {}) {
    const rateLimitKeys = [];
    const budgetKeys = [];
    let guestDailyHits = 0;
    let budgetDayCalls = 0;
    const db = {
      prepare(sql) {
        let bound = [];
        return {
          sql,
          bind(...args) {
            bound = args;
            return this;
          },
          async run() { return { success: true, results: [] }; },
          async all() { return { success: true, results: [] }; },
          async first() {
            if (/INSERT INTO rate_limits/i.test(sql)) {
              const bucketKey = String(bound[0] || "");
              rateLimitKeys.push(bucketKey);
              if (bucketKey.startsWith("rl:gemini:guest:paperask:d:")) {
                guestDailyHits += 1;
                if (rejectSecondGuestDaily && guestDailyHits >= 2) {
                  const limit = Number(bound[2] || 1);
                  return { hit_count: limit + 1, window_start: Date.now(), blocked_until: Date.now() + 3600 * 1000 };
                }
              }
              return { hit_count: 1, window_start: Date.now(), blocked_until: null };
            }
            if (/INSERT INTO ai_usage_budget/i.test(sql)) {
              const periodKey = String(bound[0] || "");
              budgetKeys.push(periodKey);
              if (periodKey.startsWith("day:")) {
                budgetDayCalls += 1;
                if (rejectSecondBudget && budgetDayCalls >= 2) {
                  return {
                    request_count: Number(bound[2] || 1),
                    estimated_cost_microusd: Number(bound[3] || 3000),
                    last_accepted_nonce: "cap-exhausted-nonce",
                    warn_sent: 1,
                  };
                }
              }
              return {
                request_count: 1,
                estimated_cost_microusd: 3000,
                last_accepted_nonce: bound[4],
                warn_sent: 0,
              };
            }
            return null;
          },
        };
      },
      async batch(stmts) {
        return stmts.map((s) => {
          const pm = String(s.sql || "").match(/^PRAGMA table_info\((\w+)\)/i);
          if (pm) return { success: true, results: (mockSchemaCols[pm[1]] || []).map((name) => ({ name })) };
          return { success: true, results: [] };
        });
      },
    };
    return { db, rateLimitKeys, budgetKeys };
  }
  function makePaperAiReq() {
    return new Request("https://olirm.pages.dev/api/papers/ask", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://olirm.pages.dev",
        "X-Olirm-Guest": "1",
        "CF-Connecting-IP": "203.0.113.55",
      },
      body: JSON.stringify({
        question: "Explain binary search time complexity briefly.",
        folder_name: "DSA",
        paper_title: "Algorithms Final",
      }),
    });
  }
  try {
    // 1. Quota & spend cap available -> rewrite runs ONCE and consumes a second quota/budget slot
    const fetchCalls1 = [];
    ctx.fetch = async (url, init) => {
      fetchCalls1.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null });
      const text = fetchCalls1.length === 1 ? observedBuggyReply : englishRewrite;
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const m1 = makePaperAiMockDb();
    const resp1 = await handlePaperAiAsk(makePaperAiReq(), { DB: m1.db, GEMINI_API_KEY: "test-dummy-key" });
    assert.equal(resp1.status, 200);
    const payload1 = await resp1.json();
    assert.equal(payload1.ok, true);
    assert.equal(fetchCalls1.length, 2, `Expected exactly 2 LLM calls (initial + 1 rewrite), got ${fetchCalls1.length}`);
    assert.equal(payload1.answer, englishRewrite);
    assert.equal(looksLikeRomanUrdu(payload1.answer), false);
    assert.equal(m1.budgetKeys.length, 4, `Expected 4 ai_usage_budget inserts (2 day + 2 month), got ${m1.budgetKeys.length}`);
    assert.equal(m1.rateLimitKeys.filter((k) => k.startsWith("rl:gemini:guest:paperask:d:")).length, 2);
    assert.equal(m1.rateLimitKeys.filter((k) => k.startsWith("rl:gemini:ip:d:")).length, 2);
    assert.ok((fetchCalls1[1].body?.systemInstruction?.parts?.[0]?.text || "").includes("STRICT REWRITE RULE"));

    // 2. Global budget / spend cap exhausted on rewrite -> skip rewrite, return initial answer cleanly
    const fetchCalls2 = [];
    ctx.fetch = async () => {
      fetchCalls2.push(1);
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: observedBuggyReply }] } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const m2 = makePaperAiMockDb({ rejectSecondBudget: true });
    const resp2 = await handlePaperAiAsk(makePaperAiReq(), { DB: m2.db, GEMINI_API_KEY: "test-dummy-key" });
    assert.equal(resp2.status, 200);
    const payload2 = await resp2.json();
    assert.equal(payload2.ok, true);
    assert.equal(fetchCalls2.length, 1, `Rewrite must be skipped when budget/spend cap is exhausted, got ${fetchCalls2.length}`);
    assert.equal(payload2.answer, observedBuggyReply);

    // 3. Guest daily quota exhausted on rewrite -> skip rewrite without charging global budget a 2nd time
    const fetchCalls3 = [];
    ctx.fetch = async () => {
      fetchCalls3.push(1);
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: observedBuggyReply }] } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const m3 = makePaperAiMockDb({ rejectSecondGuestDaily: true });
    const resp3 = await handlePaperAiAsk(makePaperAiReq(), { DB: m3.db, GEMINI_API_KEY: "test-dummy-key" });
    assert.equal(resp3.status, 200);
    const payload3 = await resp3.json();
    assert.equal(payload3.ok, true);
    assert.equal(fetchCalls3.length, 1, `Rewrite must be skipped when guest daily quota is exhausted, got ${fetchCalls3.length}`);
    assert.equal(payload3.answer, observedBuggyReply);
    assert.equal(m3.budgetKeys.length, 2, `Global ai_usage_budget must NOT be charged a 2nd time, got ${m3.budgetKeys.length}`);
  } finally {
    ctx.fetch = origFetch;
  }
}

// ===== Account Profile, Username, Export, and Delete Account Tests =====
{
  // 1. normalizeUsername validation
  const uEmpty = normalizeUsername("");
  assert.equal(uEmpty.ok, true);
  assert.equal(uEmpty.value, "");
  const uSpace = normalizeUsername("   ");
  assert.equal(uSpace.ok, true);
  assert.equal(uSpace.value, "");
  const uValid = normalizeUsername("@Alice.Dev_1");
  assert.equal(uValid.ok, true);
  assert.equal(uValid.value, "alice.dev_1");
  assert.equal(normalizeUsername("ab").ok, false, "2-char username must be rejected");
  assert.equal(normalizeUsername("a".repeat(31)).ok, false, "31-char username must be rejected");
  assert.equal(normalizeUsername("alice@bob").ok, false, "embedded @ must be rejected");
  assert.equal(normalizeUsername("alice..bob").ok, false, "consecutive dots must be rejected");
  assert.equal(normalizeUsername(".alice").ok, false, "leading dot must be rejected");
  assert.equal(normalizeUsername("alice_").ok, false, "trailing underscore must be rejected");
  assert.equal(normalizeUsername("admin").ok, false, "reserved username admin must be rejected");
  assert.equal(normalizeUsername("@Olirm").ok, false, "reserved username olirm must be rejected");

  // 2. Frontend structure checks for Account & Devices panel
  const htmlSrc = fs.readFileSync(path.resolve("docs/voice-app.html"), "utf8");
  const panelVoiceStart = htmlSrc.indexOf('id="panelVoice"');
  const panelModeStart = htmlSrc.indexOf('id="panelMode"');
  const panelAccountStart = htmlSrc.indexOf('id="panelAccount"');
  assert.ok(panelVoiceStart > 0 && panelModeStart > panelVoiceStart && panelAccountStart > panelModeStart);
  const panelVoiceHtml = htmlSrc.slice(panelVoiceStart, panelModeStart);
  const panelAccountHtml = htmlSrc.slice(panelAccountStart);
  assert.ok(!panelVoiceHtml.includes('id="changePwSection"'), "#panelVoice must not contain #changePwSection");
  for (const id of [
    "accountProfileCard",
    "accFullNameInput",
    "accUsernameInput",
    "saveProfileBtn",
    "changePwSection",
    "confirmNewPwInput",
    "toggleChangePwVisBtn",
    "exportAccountDataBtn",
    "deleteAccountBtn",
    "deleteAcctConfirmInput",
    "logoutAllBtn",
  ]) {
    assert.ok(panelAccountHtml.includes(`id="${id}"`), `#panelAccount must include #${id}`);
  }
  const appSrc = fs.readFileSync(path.resolve("docs/app.js"), "utf8");
  assert.ok(!/\.innerHTML\s*=/.test(appSrc), "docs/app.js must not assign innerHTML");
  assert.ok(appSrc.includes('"/api/auth/profile"') || appSrc.includes("/api/auth/profile"), "app.js must call /api/auth/profile");
  assert.ok(appSrc.includes("/api/auth/export"), "app.js must call /api/auth/export");
  assert.ok(appSrc.includes("/api/auth/delete-account"), "app.js must call /api/auth/delete-account");
  assert.ok(appSrc.includes("/api/auth/resend-verification"), "app.js must call /api/auth/resend-verification");

  // 3. End-to-end SQLite D1 tests (profile update, collision, privilege escalation, username login, export, delete)
  let sqliteMod = null;
  try { sqliteMod = await import("node:sqlite"); } catch {}
  if (sqliteMod && sqliteMod.DatabaseSync) {
    const { DatabaseSync } = sqliteMod;
    const schemaSql = fs.readFileSync(path.resolve("cloudflare-worker/schema.sql"), "utf8");
    const db = new DatabaseSync(":memory:");
    db.exec(schemaSql);
    const makeAdapter = (sqlite) => ({
      prepare(sql) {
        let bound = [];
        return {
          bind(...args) { bound = args; return this; },
          async first() { return sqlite.prepare(sql).get(...bound) || null; },
          async all() { return { results: sqlite.prepare(sql).all(...bound) }; },
          async run() {
            const info = sqlite.prepare(sql).run(...bound);
            return { success: true, meta: { changes: Number(info.changes || 0) } };
          },
        };
      },
      async batch(stmts) {
        const out = [];
        for (const s of stmts) out.push(await s.all());
        return out;
      },
    });
    const env = {
      DB: makeAdapter(db),
      PASSWORD_PEPPER: "unit-test-pepper-123456",
      DATA_ENCRYPTION_KEY: Buffer.from("0123456789abcdef0123456789abcdef").toString("base64"),
      CSRF_SECRET: "unit-test-csrf-secret-1234567890",
      ADMIN_EMAILS: "adm@olirm.test",
    };
    ctx.__resetSecuritySchemaState();
    await ensureSecuritySchema(env);

    const now = Date.now();
    const pwA = await hashPassword("StrongPass!1", undefined, env.PASSWORD_PEPPER);
    db.prepare(
      "INSERT INTO users (id, login_id, username, email, full_name, password_hash, password_salt, provider, role, email_verified, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, 'password', 'user', 0, ?, ?)"
    ).run("uA", "alice@test.example", "alice@test.example", "Alice Old", pwA.hashHex, pwA.saltHex, now - 86400000, now - 86400000);
    db.prepare(
      "INSERT INTO users (id, login_id, username, email, full_name, password_hash, password_salt, provider, role, email_verified, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, NULL, 'google', 'user', 1, ?, ?)"
    ).run("uB", "bob@test.example", "bob_handle", "bob@test.example", "Bob", now - 86400000, now - 86400000);
    db.prepare(
      "INSERT INTO users (id, login_id, username, email, full_name, password_hash, password_salt, provider, role, email_verified, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, NULL, NULL, 'google', 'user', 1, ?, ?)"
    ).run("uAdm", "adm@olirm.test", "adm@olirm.test", "Admin User", now, now);

    const reqA = (method, pathStr, bodyObj, tok) =>
      new Request("https://api.olirm.test" + pathStr, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + tok,
          "CF-Connecting-IP": "198.51.100.10",
        },
        body: method === "GET" ? undefined : JSON.stringify(bodyObj || {}),
      });

    const tokA = await createSession(env, "uA", reqA("GET", "/api/auth/me", null, "init"));
    const tokB = await createSession(env, "uB", reqA("GET", "/api/auth/me", null, "init"));
    const tokAdm = await createSession(env, "uAdm", reqA("GET", "/api/auth/me", null, "init"));

    // Update profile: name + username + ignore privilege escalation fields
    const rUpd = await handleUpdateProfile(
      reqA("POST", "/api/auth/profile", {
        full_name: "Alice New",
        username: "@Alice.New",
        role: "admin",
        email_verified: true,
        email: "evil@test.example",
        is_admin: true,
      }, tokA),
      env
    );
    assert.equal(rUpd.status, 200);
    const jUpd = await rUpd.json();
    assert.equal(jUpd.ok, true);
    assert.equal(jUpd.user.full_name, "Alice New");
    assert.equal(jUpd.user.username, "alice.new");
    assert.equal(jUpd.user.role, "user", "role must ignore escalation attempt");
    assert.equal(jUpd.user.email, "alice@test.example", "email must not be mutable via profile endpoint");
    assert.equal(jUpd.user.email_verified, false, "email_verified must not be mutable via profile endpoint");
    assert.equal(jUpd.user.is_admin, false);

    // Duplicate username conflict -> 409
    const rDup = await handleUpdateProfile(
      reqA("POST", "/api/auth/profile", { username: "bob_handle" }, tokA),
      env
    );
    assert.equal(rDup.status, 409);

    // Username colliding with another user's login_id -> 409
    db.prepare(
      "INSERT INTO users (id, login_id, username, email, full_name, password_hash, password_salt, provider, role, email_verified, created_at, updated_at) VALUES (?, ?, NULL, NULL, ?, NULL, NULL, 'password', 'user', 0, ?, ?)"
    ).run("uC", "taken_id", "Carol", now, now);
    const rLoginIdCol = await handleUpdateProfile(
      reqA("POST", "/api/auth/profile", { username: "taken_id" }, tokA),
      env
    );
    assert.equal(rLoginIdCol.status, 409);

    // Password login using username works
    const rLoginU = await handleLogin(
      new Request("https://api.olirm.test/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.11" },
        body: JSON.stringify({ login_id: "alice.new", password: "StrongPass!1" }),
      }),
      env
    );
    assert.equal(rLoginU.status, 200);
    const jLoginU = await rLoginU.json();
    assert.equal(jLoginU.user.username, "alice.new");

    // Seed encrypted memory & chat for export check
    const encMem = await encryptField("Alice likes tea", env);
    const encTitle = await encryptField("Morning chat", env);
    const encMsg = await encryptField("Hello Olirm", env);
    db.prepare("INSERT INTO user_memories (id, user_id, category, fact_key, fact_text, source, created_at, updated_at) VALUES (?, ?, 'personal', 'tea', ?, 'call', ?, ?)").run("m1", "uA", encMem, now, now);
    db.prepare("INSERT INTO chat_conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run("c1", "uA", encTitle, now, now);
    db.prepare("INSERT INTO chat_messages (id, conversation_id, user_id, role, content, created_at) VALUES (?, ?, ?, 'user', ?, ?)").run("msg1", "c1", "uA", encMsg, now);

    // Export returns decrypted data & strips secrets
    const rExp = await handleExportAccountData(reqA("GET", "/api/auth/export", null, tokA), env);
    assert.equal(rExp.status, 200);
    assert.ok((rExp.headers.get("Content-Disposition") || "").includes("olirm-account-data.json"));
    const expText = await rExp.text();
    for (const forbidden of ["password_hash", "password_salt", "token_hash", "ip_hash", "secret_enc"]) {
      assert.ok(!expText.includes(forbidden), `Export must not expose ${forbidden}`);
    }
    const expJson = JSON.parse(expText);
    assert.equal(expJson.account.username, "alice.new");
    assert.ok(expJson.memories.some((m) => m.fact_text === "Alice likes tea"));
    assert.equal(expJson.conversations[0].title, "Morning chat");
    assert.equal(expJson.conversations[0].messages[0].content, "Hello Olirm");

    // Delete account guardrails
    const rDelNoText = await handleDeleteAccount(reqA("POST", "/api/auth/delete-account", { current_password: "StrongPass!1" }, tokA), env);
    assert.equal(rDelNoText.status, 400);
    const rDelWrongPw = await handleDeleteAccount(reqA("POST", "/api/auth/delete-account", { confirm_text: "DELETE", current_password: "Wrong!1" }, tokA), env);
    assert.equal(rDelWrongPw.status, 401);
    const rDelWrongEmail = await handleDeleteAccount(reqA("POST", "/api/auth/delete-account", { confirm_text: "DELETE", confirm_email: "wrong@test.example" }, tokB), env);
    assert.equal(rDelWrongEmail.status, 400);

    // Admin with 2FA enabled cannot delete without verified MFA session
    db.prepare("INSERT INTO admin_totp (user_id, secret_enc, enabled, created_at, updated_at) VALUES (?, 'enc', 1, ?, ?)").run("uAdm", now, now);
    const rDelAdmNoMfa = await handleDeleteAccount(reqA("POST", "/api/auth/delete-account", { confirm_text: "DELETE", confirm_email: "adm@olirm.test" }, tokAdm), env);
    assert.equal(rDelAdmNoMfa.status, 403);

    // Successful delete of password user removes user + sessions + memories + chats and clears cookies
    const rDelOk = await handleDeleteAccount(reqA("POST", "/api/auth/delete-account", { confirm_text: "DELETE", current_password: "StrongPass!1" }, tokA), env);
    assert.equal(rDelOk.status, 200);
    const setCookies = rDelOk.headers.getSetCookie ? rDelOk.headers.getSetCookie().join(";") : (rDelOk.headers.get("Set-Cookie") || "");
    assert.ok(setCookies.includes("Max-Age=0"), "Delete must clear session cookies");
    assert.equal(db.prepare("SELECT id FROM users WHERE id = 'uA'").get(), undefined);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM sessions WHERE user_id = 'uA'").get().c, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM user_memories WHERE user_id = 'uA'").get().c, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM chat_conversations WHERE user_id = 'uA'").get().c, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM chat_messages WHERE user_id = 'uA'").get().c, 0);

    // Verify resend auth rejects Google OAuth user cleanly
    const rResendOauth = await handleResendVerificationAuth(reqA("POST", "/api/auth/resend-verification", {}, tokB), env);
    assert.equal(rResendOauth.status, 400);
  }
}

console.log("ALL COMBINED WORKER SECURITY TESTS PASSED (M7, M8, L1, L2, H1-H4, Audit Items 2/3/4/5/7/8, 30-pt Upgrades #1/#3/#4/#6/#7/#8/#9/#10/#11/#14, PasswordVerify+Revoke+NoLoadVerify+SameSiteLax, Admin2FA+GeminiBudget+Webhook+Uploads415+PagesCSP+ZeroInnerHTML+SafeFetchManual+Admin2FAUI+QR+InstantRefresh+BatchedSchemaColdStart+LanguageDetection+QuotaCountedRewrite+AccountProfileSettings).");
