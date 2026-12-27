import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const workerPath = path.resolve("cloudflare-worker/worker.js");
const src = fs.readFileSync(workerPath, "utf8");

// Load worker source in an isolated VM context (strip export default for eval inspection)
const stripped = src.replace(/export\s+default\s*\{[\s\S]*\}\s*;?\s*$/, "");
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
    "\nglobalThis.__exports = { SESSION_TTL_MS, SESSION_COOKIE_MAX_AGE_SEC, UNIFORM_LOGIN_ERROR, resolveReturnUrl, enforceRateLimit, upsertOAuthUser, deriveSessionCsrfToken, verifyCsrfAndOrigin, createSession, isAdminUser, handleSignup, handleLogin, handleVerifyEmail, handleAuthProviders, wantsBearerTokenResponse, computeLockoutDurationMs, resolveCookieSameSite, buildSessionCookieHeaders, hashPassword, handleChatList, handleChatMessages, handleChatDelete, handleChatSaveTurn, handleUpdatePreferences, handleMemoryList, inspectRequestWaf, validateOutboundUrl, encryptField, decryptField, createSignedResourceUrl, verifySignedResourceUrl, handleListSessions, handleRevokeSession, recordSecurityEvent, verifyAuditLogChain, withSingleflight, requireAdmin, generateTotpSecret, generateTotpCode, verifyTotpCode, handleAdmin2faStatus, handleAdmin2faSetup, handleAdmin2faEnable, handleAdmin2faVerify, handleAdmin2faRegenerateCodes, handleAdmin2faDisable, enforceGlobalGeminiQuota, handleAdminSummary, getGeminiBudgetSnapshot };",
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
  handleAdmin2faStatus,
  handleAdmin2faSetup,
  handleAdmin2faEnable,
  handleAdmin2faVerify,
  handleAdmin2faRegenerateCodes,
  handleAdmin2faDisable,
  enforceGlobalGeminiQuota,
  handleAdminSummary,
  getGeminiBudgetSnapshot,
} = ctx.__exports;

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

// ===== Task 3: Admin TOTP 2FA, recovery codes, safe non-lockout enrollment =====
const testSecret = generateTotpSecret();
assert.match(testSecret, /^[A-Z2-7]{32}$/, "TOTP secret must be 32-char Base32");
const fixedMs = 1766860020000;
const curStep = Math.floor(fixedMs / 1000 / 30);
const codeNow = await generateTotpCode(testSecret, fixedMs);
assert.match(codeNow, /^\d{6}$/, "TOTP code must be 6 digits");
assert.equal((await verifyTotpCode(testSecret, codeNow, fixedMs, 0)).ok, true);
assert.equal((await verifyTotpCode(testSecret, await generateTotpCode(testSecret, fixedMs - 30000), fixedMs, 0)).ok, true, "±1 step skew must pass");
assert.equal((await verifyTotpCode(testSecret, await generateTotpCode(testSecret, fixedMs - 90000), fixedMs, 0)).ok, false, "3 steps skew must fail");
assert.equal((await verifyTotpCode(testSecret, codeNow, fixedMs, curStep)).ok, false, "Same-step TOTP replay must be rejected");

const mfaState = {
  users: [
    { id: "mfa-admin", login_id: "owner@test.example", email: "owner@test.example", full_name: "Owner", provider: "google", role: "admin", email_verified: 1 },
    { id: "mfa-user", login_id: "student@test.example", email: "student@test.example", full_name: "Student", provider: "password", role: "user", email_verified: 1 },
  ],
  sessions: [],
  totp: new Map(),
  rateLimits: new Map(),
  events: [],
};
const mfaDb = {
  prepare(sql) {
    return {
      async first() {
        return null;
      },
      async all() {
        return { results: [] };
      },
      async run() {
        return { meta: { changes: 0 } };
      },
      bind(...params) {
        return {
          async first() {
            if (sql.includes("INSERT INTO rate_limits")) {
              return { hit_count: 1, window_start: params[1], blocked_until: null };
            }
            if (sql.includes("FROM sessions s INNER JOIN users u")) {
              const s = mfaState.sessions.find((x) => x.token_hash === params[0] && x.expires_at > params[1]);
              if (!s) return null;
              const u = mfaState.users.find((x) => x.id === s.user_id);
              return u ? { ...u, token_hash: s.token_hash, expires_at: s.expires_at, mfa_verified_at: s.mfa_verified_at || 0 } : null;
            }
            if (sql.includes("FROM admin_totp WHERE user_id = ?")) {
              const row = mfaState.totp.get(params[0]);
              return row ? { ...row } : null;
            }
            return null;
          },
          async all() {
            return { results: [] };
          },
          async run() {
            if (sql.startsWith("INSERT INTO sessions")) {
              mfaState.sessions.push({ token_hash: params[0], user_id: params[1], created_at: params[2], expires_at: params[3], mfa_verified_at: 0 });
              return { meta: { changes: 1 } };
            }
            if (sql.startsWith("INSERT INTO admin_totp")) {
              const [uid, pendingEnc, createdAt, updatedAt] = params;
              const cur = mfaState.totp.get(uid);
              if (!cur) {
                mfaState.totp.set(uid, { user_id: uid, secret_enc: "", pending_secret_enc: pendingEnc, enabled: 0, recovery_codes_json: null, last_step: 0, created_at: createdAt, updated_at: updatedAt });
              } else {
                // ON CONFLICT updates ONLY pending_secret_enc, preserving active secret_enc & enabled
                cur.pending_secret_enc = pendingEnc;
                cur.updated_at = updatedAt;
              }
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE admin_totp SET secret_enc = pending_secret_enc")) {
              const [rcJson, step, updatedAt, uid] = params;
              const cur = mfaState.totp.get(uid);
              if (!cur) return { meta: { changes: 0 } };
              cur.secret_enc = cur.pending_secret_enc;
              cur.pending_secret_enc = null;
              cur.enabled = 1;
              cur.recovery_codes_json = rcJson;
              cur.last_step = step;
              cur.updated_at = updatedAt;
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE admin_totp SET last_step = ?, updated_at = ? WHERE user_id = ? AND last_step < ?")) {
              const [step, updatedAt, uid, cmpStep] = params;
              const cur = mfaState.totp.get(uid);
              if (!cur || Number(cur.last_step || 0) >= Number(cmpStep)) return { meta: { changes: 0 } };
              cur.last_step = step;
              cur.updated_at = updatedAt;
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE admin_totp SET recovery_codes_json = ?, last_step = ?, updated_at = ? WHERE user_id = ? AND last_step < ?")) {
              const [rcJson, step, updatedAt, uid, cmpStep] = params;
              const cur = mfaState.totp.get(uid);
              if (!cur || Number(cur.last_step || 0) >= Number(cmpStep)) return { meta: { changes: 0 } };
              cur.recovery_codes_json = rcJson;
              cur.last_step = step;
              cur.updated_at = updatedAt;
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE admin_totp SET recovery_codes_json = ?, updated_at = ? WHERE user_id = ? AND recovery_codes_json = ?")) {
              const [nextJson, updatedAt, uid, expectedJson] = params;
              const cur = mfaState.totp.get(uid);
              if (!cur || String(cur.recovery_codes_json || "") !== String(expectedJson)) return { meta: { changes: 0 } };
              cur.recovery_codes_json = nextJson;
              cur.updated_at = updatedAt;
              return { meta: { changes: 1 } };
            }
            if (sql.startsWith("DELETE FROM admin_totp WHERE user_id = ?")) {
              const existed = mfaState.totp.delete(params[0]);
              return { meta: { changes: existed ? 1 : 0 } };
            }
            if (sql.startsWith("UPDATE sessions SET mfa_verified_at = ? WHERE token_hash = ?")) {
              const s = mfaState.sessions.find((x) => x.token_hash === params[1]);
              if (s) s.mfa_verified_at = params[0];
              return { meta: { changes: s ? 1 : 0 } };
            }
            if (sql.startsWith("UPDATE sessions SET mfa_verified_at = NULL WHERE user_id = ?")) {
              for (const s of mfaState.sessions) if (s.user_id === params[0]) s.mfa_verified_at = null;
              return { meta: { changes: 1 } };
            }
            if (sql.startsWith("INSERT INTO security_events")) {
              mfaState.events.push({ event_type: params[3], severity: params[4] });
            }
            return { meta: { changes: 1 } };
          },
        };
      },
    };
  },
};

const mfaEnv = { DB: mfaDb, DATA_ENCRYPTION_KEY: "test-dek-for-totp-encryption-xyz", CSRF_SECRET: "test-csrf-for-mfa", REQUIRE_ADMIN_2FA: "true" };
const mfaEnvNoSecret = { DB: mfaDb };
const adminTok1 = await createSession(mfaEnv, "mfa-admin");
const userTok = await createSession(mfaEnv, "mfa-user");
const adminHdr1 = { Authorization: "Bearer " + adminTok1, "Content-Type": "application/json" };
const userHdr = { Authorization: "Bearer " + userTok, "Content-Type": "application/json" };

// Non-admin blocked from 2FA endpoints
assert.equal((await handleAdmin2faStatus(new Request("https://olirm.pages.dev/api/admin/2fa/status", { headers: userHdr }), mfaEnv)).status, 403);
// REQUIRE_ADMIN_2FA blocks admin summary until enrolled, but STILL allows setup/status
const needSetupResp = await handleAdminSummary(new Request("https://olirm.pages.dev/api/admin/summary", { headers: adminHdr1 }), mfaEnv);
assert.equal(needSetupResp.status, 403);
assert.equal((await needSetupResp.json()).mfa_setup_required, true);
assert.equal((await handleAdmin2faStatus(new Request("https://olirm.pages.dev/api/admin/2fa/status", { headers: adminHdr1 }), mfaEnv)).status, 200);
// Fail closed without encryption secret (never stores plaintext TOTP secret)
assert.equal((await handleAdmin2faSetup(new Request("https://olirm.pages.dev/api/admin/2fa/setup", { method: "POST", headers: adminHdr1, body: "{}" }), mfaEnvNoSecret)).status, 503);

// Safe enrollment: setup writes pending_secret_enc only; invalid code leaves enabled=0
const setupJson = await (await handleAdmin2faSetup(new Request("https://olirm.pages.dev/api/admin/2fa/setup", { method: "POST", headers: adminHdr1, body: "{}" }), mfaEnv)).json();
assert.equal(setupJson.ok, true);
assert.equal(setupJson.pending, true);
assert.ok(mfaState.totp.get("mfa-admin").pending_secret_enc.startsWith("enc:v1:"), "Pending TOTP secret must be AES-GCM encrypted");
assert.equal(mfaState.totp.get("mfa-admin").enabled, 0, "2FA must stay disabled until code is confirmed");
const badEnable = await handleAdmin2faEnable(new Request("https://olirm.pages.dev/api/admin/2fa/enable", { method: "POST", headers: adminHdr1, body: JSON.stringify({ code: "000000" }) }), mfaEnv);
assert.equal(badEnable.status, 401);
assert.equal(mfaState.totp.get("mfa-admin").enabled, 0, "Failed confirm must not enable 2FA");

// Valid confirm enables 2FA, returns 8 recovery codes, stores ONLY hashes, and marks current session verified (zero lockout!)
const enrollCode = await generateTotpCode(setupJson.secret, Date.now());
const enableJson = await (await handleAdmin2faEnable(new Request("https://olirm.pages.dev/api/admin/2fa/enable", { method: "POST", headers: adminHdr1, body: JSON.stringify({ code: enrollCode }) }), mfaEnv)).json();
assert.equal(enableJson.ok, true);
assert.equal(enableJson.enabled, true);
assert.equal(enableJson.mfa_verified, true);
assert.equal(enableJson.recovery_codes.length, 8);
assert.ok(!mfaState.totp.get("mfa-admin").recovery_codes_json.includes(enableJson.recovery_codes[0]), "Recovery codes must be hashed in D1");
assert.equal((await handleAdminSummary(new Request("https://olirm.pages.dev/api/admin/summary", { headers: adminHdr1 }), mfaEnv)).status, 200, "Enrolling session must remain verified (no lockout)");

// Second session MUST verify 2FA before accessing /api/admin/summary or rotating 2FA
const adminTok2 = await createSession(mfaEnv, "mfa-admin");
const adminHdr2 = { Authorization: "Bearer " + adminTok2, "Content-Type": "application/json" };
const unverifiedAdminResp = await handleAdminSummary(new Request("https://olirm.pages.dev/api/admin/summary", { headers: adminHdr2 }), mfaEnv);
assert.equal(unverifiedAdminResp.status, 403);
assert.equal((await unverifiedAdminResp.json()).mfa_required, true);
assert.equal((await handleAdmin2faSetup(new Request("https://olirm.pages.dev/api/admin/2fa/setup", { method: "POST", headers: adminHdr2, body: "{}" }), mfaEnv)).status, 403, "Unverified session must not rotate 2FA");

// Abandoned rotation from verified session preserves active secret_enc & enabled=1
const origActiveEnc = mfaState.totp.get("mfa-admin").secret_enc;
assert.equal((await handleAdmin2faSetup(new Request("https://olirm.pages.dev/api/admin/2fa/setup", { method: "POST", headers: adminHdr1, body: "{}" }), mfaEnv)).status, 200);
assert.equal(mfaState.totp.get("mfa-admin").secret_enc, origActiveEnc, "Abandoned rotation must preserve active secret");
assert.equal(mfaState.totp.get("mfa-admin").enabled, 1, "Abandoned rotation must keep 2FA enabled");

// Parallel recovery-code replay: ONLY 1 of 5 parallel attempts may succeed!
const singleRc = enableJson.recovery_codes[0];
const rcParallel = await Promise.all(
  Array.from({ length: 5 }, () =>
    handleAdmin2faVerify(new Request("https://olirm.pages.dev/api/admin/2fa/verify", { method: "POST", headers: adminHdr2, body: JSON.stringify({ code: singleRc }) }), mfaEnv)
  )
);
assert.equal(rcParallel.filter((r) => r.status === 200).length, 1, "Exactly 1 parallel recovery-code verify must succeed");
assert.equal(rcParallel.filter((r) => r.status === 401).length, 4, "All concurrent replays of recovery code must fail");
assert.equal((await handleAdminSummary(new Request("https://olirm.pages.dev/api/admin/summary", { headers: adminHdr2 }), mfaEnv)).status, 200);

// Disable 2FA with recovery code clears row and resets mfa_verified_at
const disResp = await handleAdmin2faDisable(new Request("https://olirm.pages.dev/api/admin/2fa/disable", { method: "POST", headers: adminHdr2, body: JSON.stringify({ code: enableJson.recovery_codes[1] }) }), mfaEnv);
assert.equal(disResp.status, 200);
assert.equal(mfaState.totp.has("mfa-admin"), false);

// ===== Task 4: Global + Per-IP Gemini quota anti-bypass (parallel + multi-account + spend caps) =====
function makeQuotaDb() {
  const rl = new Map();
  const budget = new Map();
  return {
    rl,
    budget,
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async first() {
              await Promise.resolve();
              if (sql.includes("INSERT INTO rate_limits")) {
                const [key, now, maxHits, winMs] = params;
                const cur = rl.get(key);
                let next;
                if (!cur || now - cur.window_start >= winMs) {
                  next = { hit_count: 1, window_start: now, blocked_until: 1 > maxHits ? now + winMs : null, updated_at: now };
                } else if (cur.blocked_until && now < cur.blocked_until) {
                  next = { ...cur, updated_at: now };
                } else {
                  const hit = cur.hit_count + 1;
                  next = { hit_count: hit, window_start: cur.window_start, blocked_until: hit > maxHits ? cur.window_start + winMs : null, updated_at: now };
                }
                rl.set(key, next);
                return next;
              }
              if (sql.includes("INSERT INTO ai_usage_budget")) {
                const [periodKey, opCost, maxReq, maxMicro, nonce, now] = params;
                const cur = budget.get(periodKey);
                let next;
                if (!cur) {
                  const ok = 1 <= maxReq && opCost <= maxMicro;
                  next = { period_key: periodKey, request_count: ok ? 1 : 0, estimated_cost_microusd: ok ? opCost : 0, last_accepted_nonce: ok ? nonce : "", warn_sent: 0, updated_at: now };
                } else {
                  const ok = cur.request_count + 1 <= maxReq && cur.estimated_cost_microusd + opCost <= maxMicro;
                  next = {
                    ...cur,
                    request_count: ok ? cur.request_count + 1 : cur.request_count,
                    estimated_cost_microusd: ok ? cur.estimated_cost_microusd + opCost : cur.estimated_cost_microusd,
                    last_accepted_nonce: ok ? nonce : cur.last_accepted_nonce,
                    updated_at: now,
                  };
                }
                budget.set(periodKey, next);
                return { ...next };
              }
              if (sql.includes("FROM ai_usage_budget WHERE period_key = ?")) {
                const row = budget.get(params[0]);
                return row ? { ...row } : null;
              }
              return null;
            },
            async all() { return { results: [] }; },
            async run() {
              if (sql.includes("UPDATE ai_usage_budget SET request_count = MAX(0")) {
                const [opCost, key] = params;
                const cur = budget.get(key);
                if (cur) {
                  cur.request_count = Math.max(0, cur.request_count - 1);
                  cur.estimated_cost_microusd = Math.max(0, cur.estimated_cost_microusd - opCost);
                }
              } else if (sql.includes("UPDATE ai_usage_budget SET warn_sent = 1")) {
                const cur = budget.get(params[0]);
                if (cur) cur.warn_sent = 1;
              }
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
}

// 4a) 30 parallel requests against GEMINI_DAILY_GLOBAL_LIMIT=5 -> exact 5 allowed, 25 denied
const qDb1 = makeQuotaDb();
const qEnv1 = { DB: qDb1, GEMINI_DAILY_GLOBAL_LIMIT: "5", GEMINI_DAILY_PER_IP_LIMIT: "100", GEMINI_DAILY_SPEND_CAP_USD: "100", GEMINI_MONTHLY_SPEND_CAP_USD: "500" };
const qPar = await Promise.all(
  Array.from({ length: 30 }, (_, i) =>
    enforceGlobalGeminiQuota(qEnv1, new Request("https://olirm.pages.dev/api/papers/ask", { headers: { "CF-Connecting-IP": `198.51.100.${i + 1}` } }), { operation: "paper_ai", userId: `u-${i}` })
  )
);
assert.equal(qPar.filter((r) => r.allowed).length, 5, "Exactly 5 of 30 parallel requests must pass global daily Gemini limit");
assert.equal(qPar.filter((r) => !r.allowed).length, 25);

// 4b) Multi-account SAME IP: 10 distinct users from 1 IP against GEMINI_DAILY_PER_IP_LIMIT=4 -> exact 4 allowed
const qDb2 = makeQuotaDb();
const qEnv2 = { DB: qDb2, GEMINI_DAILY_GLOBAL_LIMIT: "500", GEMINI_DAILY_PER_IP_LIMIT: "4", GEMINI_DAILY_SPEND_CAP_USD: "100", GEMINI_MONTHLY_SPEND_CAP_USD: "500" };
const qSameIp = await Promise.all(
  Array.from({ length: 10 }, (_, i) =>
    enforceGlobalGeminiQuota(qEnv2, new Request("https://olirm.pages.dev/api/session", { headers: { "CF-Connecting-IP": "203.0.113.77" } }), { operation: "live_session", userId: `acct-${i}` })
  )
);
assert.equal(qSameIp.filter((r) => r.allowed).length, 4, "Same-IP multi-account burst must cap at GEMINI_DAILY_PER_IP_LIMIT");

// 4c) Multi-account ROTATING IPs: 10 distinct users from 10 IPs against GEMINI_DAILY_GLOBAL_LIMIT=6 -> exact 6 allowed
const qDb3 = makeQuotaDb();
const qEnv3 = { DB: qDb3, GEMINI_DAILY_GLOBAL_LIMIT: "6", GEMINI_DAILY_PER_IP_LIMIT: "50", GEMINI_DAILY_SPEND_CAP_USD: "100", GEMINI_MONTHLY_SPEND_CAP_USD: "500" };
const qRotIp = await Promise.all(
  Array.from({ length: 10 }, (_, i) =>
    enforceGlobalGeminiQuota(qEnv3, new Request("https://olirm.pages.dev/api/session", { headers: { "CF-Connecting-IP": `192.0.2.${i + 1}` } }), { operation: "live_session", userId: `rot-${i}` })
  )
);
assert.equal(qRotIp.filter((r) => r.allowed).length, 6, "Rotating-IP multi-account burst must cap at GEMINI_DAILY_GLOBAL_LIMIT");

// 4d) Daily & monthly USD spend cap enforcement
const qDb4 = makeQuotaDb();
const qEnv4 = { DB: qDb4, GEMINI_DAILY_GLOBAL_LIMIT: "500", GEMINI_DAILY_PER_IP_LIMIT: "500", GEMINI_DAILY_SPEND_CAP_USD: "0.03", GEMINI_MONTHLY_SPEND_CAP_USD: "1" };
const s1 = await enforceGlobalGeminiQuota(qEnv4, null, { operation: "live_session" }); // $0.015
const s2 = await enforceGlobalGeminiQuota(qEnv4, null, { operation: "live_session" }); // $0.030
const s3 = await enforceGlobalGeminiQuota(qEnv4, null, { operation: "live_session" }); // $0.045 -> blocked!
assert.equal(s1.allowed, true);
assert.equal(s2.allowed, true);
assert.equal(s3.allowed, false, "Daily USD spend cap must block excess live_session requests");

// 4e) Fail-closed on D1 errors across quota/2FA/session/paperask buckets
assert.equal((await enforceGlobalGeminiQuota(brokenEnv, null, { operation: "paper_ai" })).allowed, false);
assert.equal((await enforceRateLimit(brokenEnv, "rl:quota:session:d:u1", 60, 86400000)).allowed, false);
assert.equal((await enforceRateLimit(brokenEnv, "rl:session:u:u1", 25, 600000)).allowed, false);
assert.equal((await enforceRateLimit(brokenEnv, "rl:paperask:u:u1", 40, 600000)).allowed, false);
assert.equal((await enforceRateLimit(brokenEnv, "rl:2fa:u:u1", 8, 900000)).allowed, false);

// 4f) Static coverage checks for all 5 Gemini paths, D1 guest limits, and legacyHashToken compat
assert.ok(src.includes('operation: "live_session"'), "handleCreateSession must enforce global Gemini quota");
assert.ok(src.includes('operation: "paper_ai"'), "handlePaperAiAsk must enforce global Gemini quota");
assert.ok(src.includes('operation: "memory_extract"'), "handleMemoryExtract must enforce global Gemini quota");
assert.ok(src.includes('operation: "live_lookup"'), "handleToolCall lookup_live_info must enforce global Gemini quota");
assert.ok(src.includes('operation: "chat_translate"'), "translateChatTurnToEnglish must enforce global Gemini quota");
assert.ok(src.includes("rl:gemini:guest:session:10m:"), "Guest voice sessions must use D1 enforceRateLimit");
assert.ok(src.includes("rl:gemini:guest:paperask:10m:"), "Guest Paper AI must use D1 enforceRateLimit");
assert.ok(src.includes("rl:gemini:guest:tool:10m:"), "Guest tool calls must use D1 enforceRateLimit");
assert.ok(appJsSrc.includes('hashAuthOk === "1" || Boolean(legacyHashToken)'), "docs/app.js must hydrate legacy OAuth #auth_token redirect via cookie /api/auth/me");
assert.ok(appJsSrc.includes("/api/admin/2fa/status"), "docs/app.js must wire Admin 2FA controls");
const snap = await getGeminiBudgetSnapshot(qEnv4);
assert.equal(snap.daily_requests, 2);

console.log("ALL COMBINED WORKER SECURITY TESTS PASSED (M7, M8, L1, L2, H1-H4, Audit Items 2/3/4/5/7/8, 30-pt Upgrades #1/#3/#4/#6/#7/#8/#9/#10/#11/#14, PasswordVerify+Revoke+NoLoadVerify+SameSiteLax, Admin2FA, GlobalGeminiQuota).");
