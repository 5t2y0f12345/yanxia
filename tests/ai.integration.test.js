import { test, after } from "node:test";
import assert from "node:assert/strict";
import mysql from "mysql2/promise";
import { randomUUID } from "node:crypto";
import { openDatabase } from "../server/db.js";
import { createModerationService } from "../server/moderation/service.js";
process.env.MYSQL_USER =
  process.env.MYSQL_TEST_USER || process.env.MYSQL_USER || "root";
process.env.MYSQL_PASSWORD =
  process.env.MYSQL_TEST_PASSWORD || process.env.MYSQL_PASSWORD || "";
const connection = await mysql.createConnection({
  host: process.env.MYSQL_HOST || "127.0.0.1",
  port: Number(process.env.MYSQL_PORT) || 3306,
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
});
const database = "yanxia_ai_test_" + Date.now();
await connection.query(
  "CREATE DATABASE `" +
    database +
    "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
);
const db = await openDatabase({ database });
after(async () => {
  await db.close();
  await connection.query("DROP DATABASE `" + database + "`");
  await connection.end();
});
const original =
  "请为校园读书活动撰斜一段清晰自然的预告，保留活动时间和地点，列出参与方式，并使用温和友善的语气。";
const pass = () => ({
  judge: "pass",
  fixed_content: original.replace("撰斜", "撰写"),
  modify_note: "将“撰斜”改为“撰写”",
  reason: "",
  comment: "",
  issue_codes: ["minor_language"],
  evidence: [],
  meaning_preserved: true,
});
let provider = {
  model: "test-only",
  review: async () => pass(),
  verify: async () => ({ equivalent: true, minor_only: true, note: "仅错字" }),
};
async function item(content = original) {
  const id = randomUUID(),
    data = {
      title: "读书活动预告",
      summary: "用于校园读书活动预告",
      content,
      category: "write",
      tool: "通用对话",
      domain: "校园",
      tags: [],
      sourceType: "original",
      sourceAuthor: "佚名",
      sourceUrl: "",
      sourceNote: "未提供出处",
      allowMinorEdits: true,
    };
  await db
    .prepare(
      "INSERT INTO prompts(id,data,status,review_note,created,updated) VALUES (?,?,'pending','',?,?)",
    )
    .run(
      id,
      JSON.stringify(data),
      new Date().toISOString(),
      new Date().toISOString(),
    );
  return db.prepare("SELECT * FROM prompts WHERE id=?").get(id);
}
test("AI correction publishes only the fixed snapshot and preserves original and audit", async () => {
  const s = createModerationService(db, provider),
    p = await item();
  await s.enqueue(p);
  assert.ok(await s.runOnce());
  const personal = await db
    .prepare("SELECT * FROM prompts WHERE id=?")
    .get(p.id);
  assert.equal(personal.status, "approved");
  assert.equal(JSON.parse(personal.data).content, original);
  const pub = await db
    .prepare("SELECT * FROM prompts WHERE source_id=?")
    .get(p.id);
  assert.equal(JSON.parse(pub.data).content, pass().fixed_content);
  const log = await db
    .prepare("SELECT * FROM moderation_jobs WHERE prompt_id=?")
    .get(p.id);
  assert.equal(log.outcome, "pass");
  assert.equal(JSON.parse(log.snapshot).content, original);
});
test("uncertain semantic verification and provider failure never auto-publish", async () => {
  for (const error of [false, true]) {
    const bad = {
      ...provider,
      verify: async () => ({ equivalent: false, minor_only: false }),
      review: async () => {
        if (error) throw new Error("fake timeout");
        return pass();
      },
    };
    const s = createModerationService(db, bad),
      p = await item();
    await s.enqueue(p);
    await s.runOnce();
    assert.equal(
      (await db.prepare("SELECT * FROM prompts WHERE id=?").get(p.id)).status,
      "pending",
    );
    assert.equal(
      (
        await db
          .prepare("SELECT * FROM moderation_jobs WHERE prompt_id=?")
          .get(p.id)
      ).outcome,
      "manual",
    );
  }
});
test("severe supported rejection produces an actionable author-facing reason", async () => {
  const p = await item("加群购买加群购买加群购买");
  const s = createModerationService(db, {
    ...provider,
    review: async () => ({
      judge: "reject",
      fixed_content: "",
      modify_note: "",
      reason: "正文只有购买广告，请提交可复用的提示词任务。",
      comment: "",
      issue_codes: ["spam"],
      evidence: [{ field: "content", excerpt: "加群购买", note: "广告内容" }],
      meaning_preserved: false,
    }),
  });
  await s.enqueue(p);
  await s.runOnce();
  const changed = await db
    .prepare("SELECT * FROM prompts WHERE id=?")
    .get(p.id);
  assert.equal(changed.status, "rejected");
  assert.match(changed.review_note, /购买广告/);
});
test("editing a queued draft prevents the stale AI result from being applied", async () => {
  const p = await item(),
    s = createModerationService(db, provider);
  await s.enqueue(p);
  await db
    .prepare("UPDATE prompts SET status='draft',version=version+1 WHERE id=?")
    .run(p.id);
  await s.runOnce();
  assert.equal(
    (await db.prepare("SELECT * FROM prompts WHERE id=?").get(p.id)).status,
    "draft",
  );
  assert.equal(
    (
      await db
        .prepare("SELECT * FROM moderation_jobs WHERE prompt_id=?")
        .get(p.id)
    ).outcome,
    "stale",
  );
});
test("two workers cannot apply the same submission twice", async () => {
  let calls = 0;
  const s = createModerationService(db, {
      ...provider,
      review: async () => {
        calls++;
        return pass();
      },
    }),
    p = await item();
  await s.enqueue(p);
  await Promise.all([s.runOnce(), s.runOnce()]);
  assert.equal(calls, 1);
  assert.equal(
    (
      await db
        .prepare("SELECT COUNT(*) as count FROM prompts WHERE source_id=?")
        .get(p.id)
    ).count,
    1,
  );
});
test("assist mode records suggestions without deciding, and off mode avoids API calls", async () => {
  let calls = 0;
  const s = createModerationService(db, {
    ...provider,
    review: async () => {
      calls++;
      return pass();
    },
  });
  await db
    .prepare(
      "INSERT INTO metadata(meta_key,value) VALUES ('ai_review_mode','assist') ON DUPLICATE KEY UPDATE value='assist'",
    )
    .run();
  let p = await item();
  await s.enqueue(p);
  await s.runOnce();
  assert.equal(
    (await db.prepare("SELECT * FROM prompts WHERE id=?").get(p.id)).status,
    "pending",
  );
  assert.equal(calls, 1);
  await db
    .prepare("UPDATE metadata SET value='off' WHERE meta_key='ai_review_mode'")
    .run();
  p = await item();
  await s.enqueue(p);
  await s.runOnce();
  assert.equal(calls, 1);
});
