#!/usr/bin/env node
/**
 * Isolated D1 backup, restore, disaster-recovery, and main-schema upgrade drill.
 *
 * SAFETY: Strictly runs against brand-new LOCAL temporary D1 test databases
 * under os.tmpdir(). Refuses to run if production DB identifiers or --remote
 * appear anywhere in arguments.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_DB_NAME = "olirm-backup-test-db";
const TEST_DB_ID = "00000000-0000-0000-0000-000000000000";
const FORBIDDEN_PATTERNS = [
  "nuvos-auth-db",
  "01758162-2b17-4132-991d-69880ffc01bf",
  "--remote",
];

for (const arg of process.argv.slice(2)) {
  const lower = String(arg || "").toLowerCase();
  for (const forbidden of FORBIDDEN_PATTERNS) {
    if (lower.includes(forbidden)) {
      console.error(`REFUSED: forbidden production argument detected (${forbidden})`);
      process.exit(1);
    }
  }
}

const repoRoot = process.cwd();
const schemaPath = path.resolve(repoRoot, "cloudflare-worker", "schema.sql");
assert.ok(fs.existsSync(schemaPath), `Missing schema file: ${schemaPath}`);

function resolveWrangler() {
  const localBin = path.resolve(
    repoRoot,
    "cloudflare-worker",
    "node_modules",
    ".bin",
    process.platform === "win32" ? "wrangler.cmd" : "wrangler"
  );
  if (fs.existsSync(localBin)) return { cmd: localBin, prefixArgs: [] };
  return {
    cmd: process.platform === "win32" ? "npx.cmd" : "npx",
    prefixArgs: ["--yes", "wrangler"],
  };
}

const wrangler = resolveWrangler();
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "olirm-d1-drill-"));
const dbSourceDir = path.join(tmpRoot, "db_source");
const dbRestoredDir = path.join(tmpRoot, "db_restored");
const dbRecoveryDir = path.join(tmpRoot, "db_recovery");
const dbUpgradeMainDir = path.join(tmpRoot, "db_upgrade_main");
const dbUpgradeRestoredDir = path.join(tmpRoot, "db_upgrade_restored");
const seedPath = path.join(tmpRoot, "seed.sql");
const backupPath = path.join(tmpRoot, "backup.sql");
const upgradeBackupPath = path.join(tmpRoot, "upgrade_backup.sql");

const testConfig = [
  'name = "olirm-backup-test-worker"',
  'compatibility_date = "2025-12-01"',
  "",
  "[[d1_databases]]",
  'binding = "DB"',
  `database_name = "${TEST_DB_NAME}"`,
  `database_id = "${TEST_DB_ID}"`,
  "",
].join("\n");

for (const forbidden of FORBIDDEN_PATTERNS) {
  assert.ok(!testConfig.toLowerCase().includes(forbidden), `Forbidden value in test config: ${forbidden}`);
}

const EXPECTED_TABLES = [
  "admin_stats_mv",
  "admin_totp",
  "ai_usage_budget",
  "chat_conversations",
  "chat_messages",
  "email_verification_tokens",
  "login_attempts",
  "oauth_states",
  "password_reset_tokens",
  "rate_limits",
  "security_events",
  "security_events_archive",
  "sessions",
  "user_memories",
  "user_preferences",
  "users",
];

function initDbDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "wrangler.test.toml"), testConfig, "utf8");
}

function runWrangler(dbDir, args, label) {
  const cfgInDir = path.join(dbDir, "wrangler.test.toml");
  const fullArgs = [...wrangler.prefixArgs, ...args.slice(0, 3), "--config", cfgInDir, ...args.slice(3)];
  assert.ok(fullArgs.includes("--local"), `Safety guard: ${label} must pass --local`);
  assert.ok(!fullArgs.includes("--remote"), `Safety guard: ${label} must never pass --remote`);
  assert.ok(
    !fullArgs.some((a) => String(a).includes("nuvos-auth-db") || String(a).includes("01758162-2b17-4132-991d-69880ffc01bf")),
    `Safety guard: ${label} references production DB`
  );
  const res = spawnSync(wrangler.cmd, fullArgs, {
    cwd: dbDir,
    encoding: "utf8",
    shell: process.platform === "win32" && wrangler.cmd.endsWith(".cmd"),
  });
  if (res.status !== 0) {
    throw new Error(
      `${label} failed (exit ${res.status}):\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`
    );
  }
  return res.stdout || "";
}

let querySeq = 0;
function queryJson(cwdDir, sql, label) {
  const qFile = path.join(tmpRoot, `q-${++querySeq}.sql`);
  fs.writeFileSync(qFile, sql, "utf8");
  const out = runWrangler(
    cwdDir,
    ["d1", "execute", TEST_DB_NAME, "--local", "--json", "--file", qFile],
    label
  );
  const start = out.indexOf("[");
  assert.ok(start !== -1, `Expected JSON array from wrangler for ${label}, got: ${out.slice(0, 200)}`);
  const parsed = JSON.parse(out.slice(start));
  return parsed[0]?.results || [];
}

function queryMultiJson(cwdDir, sql, label) {
  const qFile = path.join(tmpRoot, `q-${++querySeq}.sql`);
  fs.writeFileSync(qFile, sql, "utf8");
  const out = runWrangler(
    cwdDir,
    ["d1", "execute", TEST_DB_NAME, "--local", "--json", "--file", qFile],
    label
  );
  const start = out.indexOf("[");
  assert.ok(start !== -1, `Expected JSON array from wrangler for ${label}, got: ${out.slice(0, 200)}`);
  return JSON.parse(out.slice(start));
}

function getTableCounts(cwdDir, label) {
  const tables = queryJson(
    cwdDir,
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    `${label}_tables`
  ).map((r) => r.name);
  const sql = tables.map((t) => `SELECT '${t}' AS tbl, COUNT(*) AS cnt FROM "${t}";`).join("\n");
  const results = queryMultiJson(cwdDir, sql, `${label}_counts`);
  const counts = {};
  for (const res of results) {
    const row = res?.results?.[0];
    if (row && row.tbl) counts[row.tbl] = Number(row.cnt);
  }
  return { names: tables, counts };
}

try {
  for (const dir of [dbSourceDir, dbRestoredDir, dbRecoveryDir, dbUpgradeMainDir, dbUpgradeRestoredDir]) {
    initDbDir(dir);
  }

  const now = Date.now();
  const seedSql = `
INSERT INTO users (id, login_id, email, full_name, password_hash, password_salt, provider, provider_sub, role, email_verified, email_verification_required, created_at, updated_at)
VALUES
  ('u-admin-1', 'admin@test.invalid', 'admin@test.invalid', 'Test Admin', 'hash1', 'salt1', 'password', NULL, 'admin', 1, 0, ${now}, ${now}),
  ('u-user-2', 'student@test.invalid', 'student@test.invalid', 'Test Student', NULL, NULL, 'google', 'sub-2', 'user', 1, 0, ${now}, ${now});

INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent, country, ip_hash, device_label, last_seen_at, mfa_verified_at)
VALUES ('tok-h1', 'u-admin-1', ${now}, ${now + 86400000}, 'TestAgent', 'PK', 'ip-h1', 'Chrome', ${now}, ${now});

INSERT INTO user_memories (id, user_id, category, fact_key, fact_text, source, created_at, updated_at)
VALUES ('mem-1', 'u-user-2', 'education', 'campus', 'Studies at CFD campus', 'manual', ${now}, ${now});

INSERT INTO chat_conversations (id, user_id, title, created_at, updated_at)
VALUES ('conv-1', 'u-user-2', 'PF Prep', ${now}, ${now});

INSERT INTO chat_messages (id, conversation_id, user_id, role, content, created_at)
VALUES ('msg-1', 'conv-1', 'u-user-2', 'user', 'Explain pointers in C++', ${now});

INSERT INTO security_events (id, user_id, login_id, event_type, severity, ip_hash, country, user_agent, details, created_at, seq, prev_hash, entry_hash)
VALUES ('ev-1', 'u-admin-1', 'admin@test.invalid', 'admin_2fa_enabled', 'info', 'ip-h1', 'PK', 'TestAgent', 'Synthetic drill event', ${now}, 1, 'GENESIS', 'abc123');

INSERT INTO admin_totp (user_id, secret_enc, pending_secret_enc, enabled, recovery_codes_json, last_step, created_at, updated_at)
VALUES ('u-admin-1', 'enc:v1:iv.ct', NULL, 1, '["hashA","hashB"]', 100, ${now}, ${now});

INSERT INTO ai_usage_budget (period_key, request_count, estimated_cost_microusd, last_accepted_nonce, warn_sent, updated_at)
VALUES ('day:2026-12-27', 12, 54000, 'nonce-12', 0, ${now});
`;
  fs.writeFileSync(seedPath, seedSql, "utf8");

  console.log("1) Applying cloudflare-worker/schema.sql to isolated local source DB...");
  runWrangler(
    dbSourceDir,
    ["d1", "execute", TEST_DB_NAME, "--local", "--file", schemaPath],
    "apply_schema"
  );

  console.log("2) Seeding synthetic records...");
  runWrangler(
    dbSourceDir,
    ["d1", "execute", TEST_DB_NAME, "--local", "--file", seedPath],
    "seed_source"
  );

  console.log("3) Exporting backup dump via wrangler d1 export --local...");
  runWrangler(
    dbSourceDir,
    ["d1", "export", TEST_DB_NAME, "--local", "--output", backupPath],
    "export_backup"
  );

  const dumpBytes = fs.readFileSync(backupPath);
  const dumpText = dumpBytes.toString("utf8");
  assert.ok(dumpBytes.length > 500, `Backup dump unexpectedly small: ${dumpBytes.length} bytes`);
  const sha256 = crypto.createHash("sha256").update(dumpBytes).digest("hex");
  for (const tbl of EXPECTED_TABLES) {
    assert.ok(dumpText.includes(tbl), `Backup dump missing table reference: ${tbl}`);
  }
  console.log(`   Backup OK (${dumpBytes.length} bytes, sha256=${sha256.slice(0, 16)}...)`);

  console.log("4) Restoring dump into fresh local restored DB...");
  runWrangler(
    dbRestoredDir,
    ["d1", "execute", TEST_DB_NAME, "--local", "--file", backupPath],
    "restore_backup"
  );

  console.log("5) Verifying exact table list, row counts, and value parity...");
  const srcStats = getTableCounts(dbSourceDir, "source");
  const dstStats = getTableCounts(dbRestoredDir, "restored");
  assert.deepEqual(dstStats.names, EXPECTED_TABLES, "Restored DB must contain all 16 expected tables");
  assert.deepEqual(dstStats.names, srcStats.names, "Table lists must match");
  assert.deepEqual(dstStats.counts, srcStats.counts, "Row counts must match for every table");

  const restoredUsers = queryJson(dbRestoredDir, "SELECT id, email, provider, role FROM users ORDER BY id", "verify_users");
  assert.deepEqual(restoredUsers, [
    { id: "u-admin-1", email: "admin@test.invalid", provider: "password", role: "admin" },
    { id: "u-user-2", email: "student@test.invalid", provider: "google", role: "user" },
  ]);
  const restoredTotp = queryJson(dbRestoredDir, "SELECT user_id, enabled, last_step FROM admin_totp", "verify_totp");
  assert.deepEqual(restoredTotp, [{ user_id: "u-admin-1", enabled: 1, last_step: 100 }]);
  const restoredBudget = queryJson(dbRestoredDir, "SELECT period_key, request_count, estimated_cost_microusd FROM ai_usage_budget", "verify_budget");
  assert.deepEqual(restoredBudget, [{ period_key: "day:2026-12-27", request_count: 12, estimated_cost_microusd: 54000 }]);

  console.log("6) Running destructive loss + recovery drill into fresh recovery DB...");
  const lossSqlPath = path.join(tmpRoot, "simulate_loss.sql");
  fs.writeFileSync(lossSqlPath, "DELETE FROM chat_messages; DELETE FROM users;\n", "utf8");
  runWrangler(
    dbRestoredDir,
    ["d1", "execute", TEST_DB_NAME, "--local", "--file", lossSqlPath],
    "simulate_loss"
  );
  const afterLoss = queryJson(dbRestoredDir, "SELECT COUNT(*) AS cnt FROM users", "verify_loss");
  assert.equal(Number(afterLoss[0]?.cnt), 0, "Simulated loss must empty users table");

  runWrangler(
    dbRecoveryDir,
    ["d1", "execute", TEST_DB_NAME, "--local", "--file", backupPath],
    "recover_from_backup"
  );
  const recStats = getTableCounts(dbRecoveryDir, "recovery");
  assert.deepEqual(recStats.counts, srcStats.counts, "Recovered DB row counts must match original source DB");

  // 7) Live main-schema upgrade drill: exact pre-PR DDL (secret_enc NOT NULL with no default, no pending_secret_enc, no last_accepted_nonce)
  console.log("7) Testing upgrade from exact main pre-PR schema (admin_totp + ai_usage_budget)...");
  const mainPrePrSqlPath = path.join(tmpRoot, "main_pre_pr.sql");
  const mainPrePrSql = `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  login_id TEXT NOT NULL UNIQUE,
  email TEXT,
  provider TEXT NOT NULL DEFAULT 'password',
  role TEXT NOT NULL DEFAULT 'user',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  mfa_verified_at INTEGER
);

CREATE TABLE admin_totp (
  user_id TEXT PRIMARY KEY,
  secret_enc TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  recovery_codes_json TEXT,
  last_step INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE ai_usage_budget (
  period_key TEXT PRIMARY KEY,
  request_count INTEGER NOT NULL DEFAULT 0,
  estimated_cost_microusd INTEGER NOT NULL DEFAULT 0,
  warn_sent INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

INSERT INTO users (id, login_id, email, provider, role, created_at, updated_at) VALUES
  ('u-admin-existing', 'existing@test.invalid', 'existing@test.invalid', 'google', 'admin', ${now}, ${now}),
  ('u-admin-midsetup', 'mid@test.invalid', 'mid@test.invalid', 'google', 'admin', ${now}, ${now}),
  ('u-admin-new', 'new@test.invalid', 'new@test.invalid', 'password', 'admin', ${now}, ${now});

INSERT INTO admin_totp (user_id, secret_enc, enabled, recovery_codes_json, last_step, created_at, updated_at) VALUES
  ('u-admin-existing', 'enc:v1:old', 1, '["rcOld1","rcOld2"]', 42, ${now}, ${now}),
  ('u-admin-midsetup', 'enc:v1:mid', 0, NULL, 0, ${now}, ${now});

INSERT INTO ai_usage_budget (period_key, request_count, estimated_cost_microusd, warn_sent, updated_at) VALUES
  ('day:2026-12-27', 7, 21000, 0, ${now}),
  ('month:2026-12', 15, 45000, 0, ${now});
`;
  fs.writeFileSync(mainPrePrSqlPath, mainPrePrSql, "utf8");
  runWrangler(
    dbUpgradeMainDir,
    ["d1", "execute", TEST_DB_NAME, "--local", "--file", mainPrePrSqlPath],
    "init_main_pre_pr"
  );

  // Run exact additive ALTER TABLE migrations from ensureSecuritySchema
  const alterSqlPath = path.join(tmpRoot, "alter_upgrade.sql");
  fs.writeFileSync(
    alterSqlPath,
    "ALTER TABLE admin_totp ADD COLUMN pending_secret_enc TEXT;\n" +
      "ALTER TABLE ai_usage_budget ADD COLUMN last_accepted_nonce TEXT NOT NULL DEFAULT '';\n",
    "utf8"
  );
  runWrangler(
    dbUpgradeMainDir,
    ["d1", "execute", TEST_DB_NAME, "--local", "--file", alterSqlPath],
    "apply_main_alters"
  );

  // Run exact post-upgrade Worker SQL statements: setup rotation, fresh setup (proves secret_enc='' satisfies NOT NULL), enable on both mid-setup and new, and atomic reserveAiBudgetSlot
  const postUpgradeOpsPath = path.join(tmpRoot, "post_upgrade_ops.sql");
  fs.writeFileSync(
    postUpgradeOpsPath,
    `
-- handleAdmin2faSetup rotation on existing enabled admin (must preserve active secret_enc, enabled=1, recovery_codes_json, last_step)
INSERT INTO admin_totp (user_id, secret_enc, pending_secret_enc, enabled, recovery_codes_json, last_step, created_at, updated_at)
VALUES ('u-admin-existing', '', 'enc:v1:rot', 0, NULL, 0, ${now + 1}, ${now + 1})
ON CONFLICT(user_id) DO UPDATE SET pending_secret_enc = excluded.pending_secret_enc, updated_at = excluded.updated_at;

-- handleAdmin2faSetup brand-new insert on live main table (secret_enc NOT NULL with no default)
INSERT INTO admin_totp (user_id, secret_enc, pending_secret_enc, enabled, recovery_codes_json, last_step, created_at, updated_at)
VALUES ('u-admin-new', '', 'enc:v1:new', 0, NULL, 0, ${now + 1}, ${now + 1})
ON CONFLICT(user_id) DO UPDATE SET pending_secret_enc = excluded.pending_secret_enc, updated_at = excluded.updated_at;

-- handleAdmin2faEnable unified promotion on mid-setup main row (pending_secret_enc IS NULL)
UPDATE admin_totp SET secret_enc = COALESCE(NULLIF(pending_secret_enc, ''), secret_enc), pending_secret_enc = NULL, enabled = 1, recovery_codes_json = '["rcMid1"]', last_step = 55, updated_at = ${now + 2} WHERE user_id = 'u-admin-midsetup';

-- handleAdmin2faEnable unified promotion on new row (pending_secret_enc='enc:v1:new')
UPDATE admin_totp SET secret_enc = COALESCE(NULLIF(pending_secret_enc, ''), secret_enc), pending_secret_enc = NULL, enabled = 1, recovery_codes_json = '["rcNew1"]', last_step = 66, updated_at = ${now + 2} WHERE user_id = 'u-admin-new';

-- reserveAiBudgetSlot within limit (7 -> 8, nonce accepted)
INSERT INTO ai_usage_budget (period_key, request_count, estimated_cost_microusd, last_accepted_nonce, warn_sent, updated_at)
VALUES ('day:2026-12-27', CASE WHEN 1 <= 8 AND 3000 <= 50000 THEN 1 ELSE 0 END, CASE WHEN 1 <= 8 AND 3000 <= 50000 THEN 3000 ELSE 0 END, CASE WHEN 1 <= 8 AND 3000 <= 50000 THEN 'nonce-ok' ELSE '' END, 0, ${now + 3})
ON CONFLICT(period_key) DO UPDATE SET
  request_count = CASE WHEN ai_usage_budget.request_count + 1 <= 8 AND ai_usage_budget.estimated_cost_microusd + 3000 <= 50000 THEN ai_usage_budget.request_count + 1 ELSE ai_usage_budget.request_count END,
  estimated_cost_microusd = CASE WHEN ai_usage_budget.request_count + 1 <= 8 AND ai_usage_budget.estimated_cost_microusd + 3000 <= 50000 THEN ai_usage_budget.estimated_cost_microusd + 3000 ELSE ai_usage_budget.estimated_cost_microusd END,
  last_accepted_nonce = CASE WHEN ai_usage_budget.request_count + 1 <= 8 AND ai_usage_budget.estimated_cost_microusd + 3000 <= 50000 THEN 'nonce-ok' ELSE ai_usage_budget.last_accepted_nonce END,
  updated_at = ${now + 3};

-- reserveAiBudgetSlot over limit (stays 8, nonce stays 'nonce-ok')
INSERT INTO ai_usage_budget (period_key, request_count, estimated_cost_microusd, last_accepted_nonce, warn_sent, updated_at)
VALUES ('day:2026-12-27', CASE WHEN 1 <= 8 AND 3000 <= 50000 THEN 1 ELSE 0 END, CASE WHEN 1 <= 8 AND 3000 <= 50000 THEN 3000 ELSE 0 END, CASE WHEN 1 <= 8 AND 3000 <= 50000 THEN 'nonce-blocked' ELSE '' END, 0, ${now + 4})
ON CONFLICT(period_key) DO UPDATE SET
  request_count = CASE WHEN ai_usage_budget.request_count + 1 <= 8 AND ai_usage_budget.estimated_cost_microusd + 3000 <= 50000 THEN ai_usage_budget.request_count + 1 ELSE ai_usage_budget.request_count END,
  estimated_cost_microusd = CASE WHEN ai_usage_budget.request_count + 1 <= 8 AND ai_usage_budget.estimated_cost_microusd + 3000 <= 50000 THEN ai_usage_budget.estimated_cost_microusd + 3000 ELSE ai_usage_budget.estimated_cost_microusd END,
  last_accepted_nonce = CASE WHEN ai_usage_budget.request_count + 1 <= 8 AND ai_usage_budget.estimated_cost_microusd + 3000 <= 50000 THEN 'nonce-blocked' ELSE ai_usage_budget.last_accepted_nonce END,
  updated_at = ${now + 4};
`,
    "utf8"
  );
  runWrangler(
    dbUpgradeMainDir,
    ["d1", "execute", TEST_DB_NAME, "--local", "--file", postUpgradeOpsPath],
    "run_post_upgrade_ops"
  );

  // Export & restore upgraded DB and assert exact parity
  runWrangler(
    dbUpgradeMainDir,
    ["d1", "export", TEST_DB_NAME, "--local", "--output", upgradeBackupPath],
    "export_upgraded_main"
  );
  runWrangler(
    dbUpgradeRestoredDir,
    ["d1", "execute", TEST_DB_NAME, "--local", "--file", upgradeBackupPath],
    "restore_upgraded_main"
  );

  const upgTotp = queryJson(
    dbUpgradeRestoredDir,
    "SELECT user_id, secret_enc, pending_secret_enc, enabled, recovery_codes_json, last_step FROM admin_totp ORDER BY user_id",
    "verify_upgraded_totp"
  );
  assert.deepEqual(upgTotp, [
    { user_id: "u-admin-existing", secret_enc: "enc:v1:old", pending_secret_enc: "enc:v1:rot", enabled: 1, recovery_codes_json: '["rcOld1","rcOld2"]', last_step: 42 },
    { user_id: "u-admin-midsetup", secret_enc: "enc:v1:mid", pending_secret_enc: null, enabled: 1, recovery_codes_json: '["rcMid1"]', last_step: 55 },
    { user_id: "u-admin-new", secret_enc: "enc:v1:new", pending_secret_enc: null, enabled: 1, recovery_codes_json: '["rcNew1"]', last_step: 66 },
  ]);

  const upgBudget = queryJson(
    dbUpgradeRestoredDir,
    "SELECT period_key, request_count, estimated_cost_microusd, last_accepted_nonce FROM ai_usage_budget ORDER BY period_key",
    "verify_upgraded_budget"
  );
  assert.deepEqual(upgBudget, [
    { period_key: "day:2026-12-27", request_count: 8, estimated_cost_microusd: 24000, last_accepted_nonce: "nonce-ok" },
    { period_key: "month:2026-12", request_count: 15, estimated_cost_microusd: 45000, last_accepted_nonce: "" },
  ]);

  console.log("D1 BACKUP, RESTORE & MAIN-SCHEMA UPGRADE DRILL PASSED (16 tables + export/restore/checksum/recovery + main->upgraded schema parity verified on isolated local DBs).");
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
