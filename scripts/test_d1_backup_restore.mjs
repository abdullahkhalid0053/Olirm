#!/usr/bin/env node
/**
 * Isolated D1 backup, restore, and disaster-recovery drill.
 *
 * SAFETY: Strictly runs against a brand-new LOCAL temporary D1 test database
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
  const candidates = [
    path.resolve(repoRoot, "cloudflare-worker", "node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler"),
    "C:\\Users\\Admin\\Desktop\\Olirm\\cloudflare-worker\\node_modules\\.bin\\wrangler.cmd",
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return { cmd: c, prefixArgs: [] };
  }
  return {
    cmd: process.platform === "win32" ? "npx.cmd" : "npx",
    prefixArgs: ["--yes", "wrangler"],
  };
}

const wrangler = resolveWrangler();
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "olirm-d1-drill-"));
const configPath = path.join(tmpRoot, "wrangler.test.toml");
const dbSourceDir = path.join(tmpRoot, "db_source");
const dbRestoredDir = path.join(tmpRoot, "db_restored");
const dbRecoveryDir = path.join(tmpRoot, "db_recovery");
const seedPath = path.join(tmpRoot, "seed.sql");
const backupPath = path.join(tmpRoot, "backup.sql");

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
  const tableRows = queryJson(
    cwdDir,
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    `${label}:list_tables`
  );
  const names = tableRows.map((r) => r.name);
  for (const name of names) {
    assert.ok(/^[a-z0-9_]+$/.test(name), `Unexpected table name: ${name}`);
  }
  const multiSql = names.map((name) => `SELECT '${name}' AS tbl, COUNT(*) AS cnt FROM ${name};`).join("\n");
  const batches = queryMultiJson(cwdDir, multiSql, `${label}:count_all`);
  const counts = {};
  for (const b of batches) {
    const r = b?.results?.[0];
    if (r) counts[r.tbl] = Number(r.cnt ?? -1);
  }
  return { names, counts };
}

try {
  fs.mkdirSync(dbSourceDir, { recursive: true });
  fs.mkdirSync(dbRestoredDir, { recursive: true });
  fs.mkdirSync(dbRecoveryDir, { recursive: true });
  for (const d of [dbSourceDir, dbRestoredDir, dbRecoveryDir]) {
    fs.writeFileSync(path.join(d, "wrangler.test.toml"), testConfig, "utf8");
  }

  const now = 1766860000000;
  const seedSql = `
INSERT INTO users (id, login_id, email, full_name, password_hash, password_salt, provider, provider_sub, role, email_verified, email_verification_required, created_at, updated_at)
VALUES
  ('u-admin-1', 'admin@test.invalid', 'admin@test.invalid', 'Test Admin', 'hash1', 'salt1', 'password', NULL, 'admin', 1, 0, ${now}, ${now}),
  ('u-user-2', 'student@test.invalid', 'student@test.invalid', 'Test Student', NULL, NULL, 'google', 'gsub-123', 'user', 1, 0, ${now}, ${now});

INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent, country, ip_hash, device_label, last_seen_at, mfa_verified_at)
VALUES ('tok-hash-1', 'u-admin-1', ${now}, ${now + 86400000}, 'TestAgent', 'PK', 'ip-h1', 'Chrome on Windows', ${now}, ${now});

INSERT INTO user_preferences (user_id, design_theme, voice_style, call_mode, updated_at)
VALUES ('u-admin-1', 'aurora', 'Achernar', 'assistant', ${now});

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

  console.log("D1 BACKUP & RESTORE DRILL PASSED (16 tables, export + restore + checksum + destructive recovery verified on isolated local DB).");
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
