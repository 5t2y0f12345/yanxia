import { createFeedbackMailWorker } from "../server/feedback-mail.js";
import { test, after } from "node:test";
import mysql from "mysql2/promise";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app.js";
import { hashPassword } from "../server/auth.js";
process.env.MYSQL_USER =
  process.env.MYSQL_TEST_USER || process.env.MYSQL_USER || "root";
process.env.MYSQL_PASSWORD =
  process.env.MYSQL_TEST_PASSWORD || process.env.MYSQL_PASSWORD || "";
const admin = await mysql.createConnection({
  host: process.env.MYSQL_HOST || "127.0.0.1",
  port: Number(process.env.MYSQL_PORT) || 3306,
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
});
const database = "yanxia_test_" + Date.now();
await admin.query(
  "CREATE DATABASE `" +
    database +
    "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
);
const messages = [];
const app = await createApp({
    database,
    test: true,
    mailer: async (m) => messages.push(m),
  }),
  db = app.locals.db;
const server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}/api`;
after(async () => {
  app.locals.feedback.closeStreams();
  server.close();
  await db.close();
  await admin.query("DROP DATABASE `" + database + "`");
  await admin.end();
});
const PASSWORD = "Reliable-Password-2026!";
function client() {
  return {
    cookie: "",
    csrf: "",
    async call(path, method = "GET", body, headers = {}) {
      const res = await fetch(base + path, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "yanxia",
          ...(this.cookie
            ? {
                Cookie: this.cookie,
              }
            : {}),
          ...(this.csrf
            ? {
                "X-CSRF-Token": this.csrf,
              }
            : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await res.json();
      if (res.headers.get("set-cookie"))
        this.cookie = res.headers.get("set-cookie").split(";")[0];
      if (data.csrf) this.csrf = data.csrf;
      return {
        status: res.status,
        data,
      };
    },
  };
}
const anon = client(),
  alice = client(),
  bob = client(),
  root = client(),
  editor = client();
let privatePrompt, publicPrompt;
async function register(c, email, name) {
  assert.equal(
    (
      await c.call("/auth/code", "POST", {
        email,
        purpose: "register",
      })
    ).status,
    200,
  );
  const code = messages.at(-1).code;
  assert.match(code, /^\d{6}$/);
  const r = await c.call("/register", "POST", {
    email,
    name,
    password: PASSWORD,
    code,
  });
  assert.equal(r.status, 201);
  return r.data.user;
}
const data = {
  title: "校园活动预告模板",
  summary: "为校园活动撰写自然清晰的预告文案",
  category: "write",
  tool: "通用对话",
  domain: "校园",
  tags: ["校园", "文案"],
  content: "请为{{活动名称}}撰写预告，保留真实信息，不要虚构嘉宾。",
  basis: "作者经验：明确任务和约束。",
  example: "请为读书会撰写预告。",
  sourceType: "reference",
  sourceAuthor: "",
  sourceUrl: "",
  sourceNote: "",
};
test("public catalogue and dynamic counts begin with 24 prompts", async () => {
  const r = await anon.call("/prompts");
  assert.equal(r.data.total, 24);
  assert.equal(r.data.items.length, 12);
  const c = await anon.call("/counts");
  assert.equal(c.data.total, 24);
  assert.equal(
    Object.values(c.data.categories).reduce((a, b) => a + b, 0),
    24,
  );
  assert.equal((await anon.call("/categories")).data.length, 12);
  assert.equal((await anon.call("/prompts", "POST", data)).status, 401);
});
test("registration requires a single-use six-digit code and allows different email providers", async () => {
  assert.equal(
    (
      await anon.call("/register", "POST", {
        email: "a@gmail.com",
        name: "测试",
        password: PASSWORD,
      })
    ).status,
    400,
  );
  const a = await register(alice, "alice@gmail.com", "青禾");
  await register(bob, "bob@163.com", "知秋");
  assert.equal(a.role, "user");
  assert.equal(
    (await alice.call("/session")).data.user.email,
    "alice@gmail.com",
  );
  const reuse = await anon.call("/register", "POST", {
    email: "bob@163.com",
    name: "知秋",
    password: PASSWORD,
    code: messages.at(-1).code,
  });
  assert.equal(reuse.status, 400);
});
test("superadmin has a stable login name and must replace initial password", async () => {
  await db
    .prepare(
      "INSERT INTO users(id,email,name,password,role,permissions,created,must_change) VALUES (?,?,?,?,?,'[]',?,?)",
    )
    .run(
      "root",
      "root@qq.com",
      "站长",
      hashPassword(PASSWORD),
      "superadmin",
      new Date().toISOString(),
      1,
    );
  assert.equal(
    (
      await root.call("/login", "POST", {
        email: "站长",
        password: PASSWORD,
      })
    ).status,
    200,
  );
  assert.equal((await root.call("/categories")).status, 403);
  const changed = await root.call("/auth/password", "POST", {
    oldPassword: PASSWORD,
    password: "New-Superadmin-Password8!",
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.user.mustChangePassword, false);
  assert.equal((await root.call("/categories")).status, 200);
});
test("private prompts are isolated and edits require current version", async () => {
  const r = await alice.call("/prompts", "POST", data);
  assert.equal(r.status, 201);
  privatePrompt = r.data;
  assert.equal((await bob.call("/prompts/" + privatePrompt.id)).status, 404);
  assert.equal((await anon.call("/prompts/" + privatePrompt.id)).status, 404);
  assert.equal(
    (
      await bob.call("/prompts/" + privatePrompt.id, "PUT", {
        ...data,
        version: 1,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await alice.call("/prompts/" + privatePrompt.id, "PUT", {
        ...data,
        version: 99,
      })
    ).status,
    409,
  );
  assert.equal((await alice.call("/counts?scope=mine")).data.total, 1);
});
test("anonymous-source submissions are accepted; approval publishes a separate snapshot", async () => {
  const submitted = await alice.call(
    `/prompts/${privatePrompt.id}/submit`,
    "POST",
    {
      version: 1,
    },
  );
  assert.equal(submitted.status, 200);
  assert.equal(submitted.data.sourceAuthor, "佚名");
  assert.equal(submitted.data.sourceNote, "未提供出处");
  privatePrompt = submitted.data;
  assert.equal(
    (await alice.call("/prompts?scope=mine&submitted=1")).data.total,
    1,
  );
  assert.equal(
    (
      await bob.call(`/prompts/${privatePrompt.id}/review`, "POST", {
        action: "approve",
        version: privatePrompt.version,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await root.call(`/prompts/${privatePrompt.id}/review`, "POST", {
        action: "approve",
        version: privatePrompt.version,
      })
    ).status,
    200,
  );
  const published = await anon.call("/prompts?q=校园活动预告模板");
  assert.equal(published.data.total, 1);
  publicPrompt = published.data.items[0];
  assert.notEqual(publicPrompt.id, privatePrompt.id);
  assert.equal(publicPrompt.sourceAuthor, "佚名");
  assert.equal((await anon.call("/counts")).data.total, 25);
});
test("private changes do not alter the approved public version; reapproval preserves its id", async () => {
  const old = (await alice.call("/prompts/" + privatePrompt.id)).data;
  const updated = await alice.call("/prompts/" + privatePrompt.id, "PUT", {
    ...old,
    title: "校园活动预告模板二版",
    content: "这是新的提示词内容，要求明确列出时间地点。",
  });
  assert.equal(updated.status, 200);
  assert.equal(
    (await anon.call("/prompts/" + publicPrompt.id)).data.title,
    "校园活动预告模板",
  );
  const submitted = await alice.call(
    `/prompts/${privatePrompt.id}/submit`,
    "POST",
    {
      version: updated.data.version,
    },
  );
  assert.equal(
    (
      await root.call(`/prompts/${privatePrompt.id}/review`, "POST", {
        action: "approve",
        version: submitted.data.version,
      })
    ).status,
    200,
  );
  assert.equal(
    (await anon.call("/prompts/" + publicPrompt.id)).data.title,
    "校园活动预告模板二版",
  );
  assert.equal((await anon.call("/counts")).data.total, 25);
});
test("favorites persist, support folders, and indicate unavailable content safely", async () => {
  assert.equal(
    (
      await bob.call("/favorites/" + publicPrompt.id, "PUT", {
        folder: "校园灵感",
      })
    ).status,
    200,
  );
  assert.equal(
    (await bob.call("/prompts?scope=favorites")).data.items[0].folder,
    "校园灵感",
  );
  assert.equal((await bob.call("/counts?scope=favorites")).data.total, 1);
  assert.equal(
    (
      await root.call("/prompts/" + publicPrompt.id + "/status", "POST", {
        status: "archived",
      })
    ).status,
    200,
  );
  const f = (await bob.call("/prompts?scope=favorites")).data.items[0];
  assert.equal(f.status, "unavailable");
  assert.equal(f.content, undefined);
  assert.equal((await bob.call("/counts?scope=favorites")).data.total, 0);
  assert.equal(
    (await bob.call("/favorites/" + publicPrompt.id, "DELETE")).status,
    200,
  );
  assert.equal(
    (
      await root.call("/prompts/" + publicPrompt.id + "/status", "POST", {
        status: "published",
      })
    ).status,
    200,
  );
});
test("superadmin delegates scoped permissions; editor cannot review or delegate", async () => {
  const u = (await bob.call("/session")).data.user;
  assert.equal(
    (
      await root.call("/admin/users/" + u.id + "/permissions", "PUT", {
        permissions: ["content"],
      })
    ).status,
    200,
  );
  assert.equal((await bob.call("/session")).data.user, null);
  assert.equal(
    (
      await editor.call("/login", "POST", {
        email: "bob@163.com",
        password: PASSWORD,
      })
    ).status,
    200,
  );
  assert.equal((await editor.call("/admin/users")).status, 403);
  assert.equal(
    (
      await editor.call("/categories", "POST", {
        name: "越权分类",
        groupName: "提示词场景",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await editor.call("/prompts/" + publicPrompt.id + "/status", "POST", {
        status: "archived",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await editor.call("/admin/users/" + u.id + "/permissions", "PUT", {
        permissions: ["review"],
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await root.call("/admin/users/root/permissions", "PUT", {
        permissions: [],
      })
    ).status,
    403,
  );
  assert.equal((await editor.call("/prompts/" + privatePrompt.id)).status, 404);
});
test("category CRUD is reflected in sidebar data; deleting an occupied category is blocked", async () => {
  const added = await root.call("/categories", "POST", {
    name: "建筑设计",
    groupName: "提示词场景",
  });
  assert.equal(added.status, 201);
  assert.ok(
    (await anon.call("/categories")).data.some((c) => c.id === added.data.id),
  );
  assert.equal(
    (
      await root.call("/categories/" + added.data.id, "PUT", {
        name: "空间设计",
        groupName: "提示词场景",
      })
    ).status,
    200,
  );
  assert.equal(
    (await root.call("/categories/" + added.data.id, "DELETE")).status,
    200,
  );
  assert.equal((await root.call("/categories/write", "DELETE")).status, 409);
});
test("rejection requires a reason and is visible to the author", async () => {
  const p = (await alice.call("/prompts", "POST", data)).data;
  const pending = (await alice.call(`/prompts/${p.id}/submit`, "POST", {}))
    .data;
  assert.equal(
    (
      await root.call(`/prompts/${p.id}/review`, "POST", {
        action: "reject",
        version: pending.version,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await root.call(`/prompts/${p.id}/review`, "POST", {
        action: "reject",
        note: "请补充用途说明",
        version: pending.version,
      })
    ).status,
    200,
  );
  assert.equal(
    (await alice.call("/prompts/" + p.id)).data.reviewNote,
    "请补充用途说明",
  );
});
test("CSRF, origin checks and unsafe source URLs reject invalid requests", async () => {
  assert.equal(
    (
      await alice.call("/prompts", "POST", data, {
        "X-CSRF-Token": "",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await alice.call("/prompts", "POST", data, {
        Origin: "https://evil.example",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await alice.call("/prompts", "POST", {
        ...data,
        sourceUrl: "javascript:alert(1)",
      })
    ).status,
    400,
  );
});
test("trash, restore, history and revision reversion preserve review boundaries", async () => {
  assert.equal(
    (await root.call("/prompts/" + publicPrompt.id, "DELETE")).status,
    200,
  );
  assert.equal((await anon.call("/prompts/" + publicPrompt.id)).status, 404);
  assert.equal(
    (await root.call("/prompts/" + publicPrompt.id + "/restore", "POST", {}))
      .status,
    200,
  );
  const restored = (await root.call("/prompts/" + publicPrompt.id)).data;
  assert.equal(restored.status, "archived");
  const h = (await root.call("/prompts/" + publicPrompt.id + "/history")).data;
  assert.ok(h.length > 0);
  assert.equal(
    (
      await root.call("/prompts/" + publicPrompt.id + "/revert", "POST", {
        revisionId: h.at(-1).id,
        version: restored.version,
      })
    ).status,
    200,
  );
  assert.equal(
    (await root.call("/prompts/" + publicPrompt.id)).data.status,
    "archived",
  );
});
test("verification codes throttle resends and lock after five failures", async () => {
  const email = "otp@outlook.com";
  assert.equal(
    (
      await anon.call("/auth/code", "POST", {
        email,
        purpose: "register",
      })
    ).status,
    200,
  );
  const correct = messages.at(-1).code;
  assert.equal(
    (
      await anon.call("/auth/code", "POST", {
        email,
        purpose: "register",
      })
    ).status,
    429,
  );
  for (let i = 0; i < 5; i++)
    assert.equal(
      (
        await anon.call("/register", "POST", {
          email,
          name: "测试用户",
          password: PASSWORD,
          code: "000000",
        })
      ).status,
      400,
    );
  assert.equal(
    (
      await anon.call("/register", "POST", {
        email,
        name: "测试用户",
        password: PASSWORD,
        code: correct,
      })
    ).status,
    400,
  );
});
test("email reset revokes all previous sessions and consumes the code", async () => {
  await db
    .prepare("UPDATE email_codes SET sent=sent-61000 WHERE email=?")
    .run("alice@gmail.com");
  assert.equal(
    (
      await anon.call("/auth/code", "POST", {
        email: "alice@gmail.com",
        purpose: "reset",
      })
    ).status,
    200,
  );
  const code = messages.at(-1).code;
  assert.equal(
    (
      await anon.call("/auth/reset", "POST", {
        email: "alice@gmail.com",
        code,
        password: "New-Alice-Password8!",
      })
    ).status,
    200,
  );
  assert.equal((await alice.call("/session")).data.user, null);
  assert.equal(
    (
      await alice.call("/login", "POST", {
        email: "alice@gmail.com",
        password: PASSWORD,
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await alice.call("/login", "POST", {
        email: "alice@gmail.com",
        password: "New-Alice-Password8!",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await anon.call("/auth/reset", "POST", {
        email: "alice@gmail.com",
        code,
        password: PASSWORD,
      })
    ).status,
    400,
  );
});
test("exports contain only owned prompts; audit logs capture moderation and role changes", async () => {
  const data = (await alice.call("/export")).data;
  assert.equal(data.format, "yanxia-v1");
  assert.ok(data.prompts.every((p) => p.owned));
  const logs = (await root.call("/admin/audit")).data;
  assert.ok(logs.some((l) => l.action === "approve"));
  assert.ok(logs.some((l) => l.action === "permissions"));
});

let feedbackId;
test("feedback is private, visible to the author and permitted administrators, and persists an email job", async () => {
  assert.equal(
    (
      await anon.call("/feedback", "POST", {
        title: "复制问题",
        category: "issue",
        content: "复制提示词后，我希望能看到更明显的提示。",
      })
    ).status,
    401,
  );
  const created = await alice.call("/feedback", "POST", {
    title: "复制问题",
    category: "issue",
    content: "复制提示词后，我希望能看到更明显的提示。",
  });
  assert.equal(created.status, 201);
  feedbackId = created.data.id;
  assert.equal((await editor.call("/feedback/" + feedbackId)).status, 404);
  assert.equal((await editor.call("/feedback?scope=admin")).status, 403);
  assert.equal((await root.call("/feedback?scope=admin")).data.openCount, 1);
  const own = (await alice.call("/feedback/" + feedbackId)).data;
  assert.equal(own.messages.length, 1);
  assert.equal(own.notifications, undefined);
  const managed = (await root.call("/feedback/" + feedbackId)).data;
  assert.equal(managed.notifications[0].status, "queued");
  const before = messages.length;
  await Promise.all([
    app.locals.feedbackMail.runOnce(),
    app.locals.feedbackMail.runOnce(),
  ]);
  assert.equal(messages.length, before + 1);
  assert.equal(messages.at(-1).email, "3508044910@qq.com");
  assert.equal(messages.at(-1).kind, "feedback");
  assert.match(messages.at(-1).content, /更明显/);
  assert.equal(
    (await root.call("/feedback/" + feedbackId)).data.notifications[0].status,
    "sent",
  );
});
test("online replies, stale-version protection, closure and author follow-up preserve a full thread", async () => {
  let d = (await root.call("/feedback/" + feedbackId)).data;
  assert.equal(
    (
      await root.call(
        "/feedback/" + feedbackId + "/messages?scope=admin",
        "POST",
        {
          content: "已修复",
          version: d.version,
        },
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await root.call(
        "/feedback/" + feedbackId + "/messages?scope=admin",
        "POST",
        {
          content: "这是重复提交的旧版本回复，不应该被接受。",
          version: d.version,
        },
      )
    ).status,
    409,
  );
  d = (await alice.call("/feedback/" + feedbackId)).data;
  assert.equal(d.status, "replied");
  assert.equal(d.messages[1].kind, "admin");
  assert.equal(d.messages[1].content, "已修复");
  assert.equal((await root.call("/feedback/" + feedbackId + "/messages?scope=admin", "POST", {content: "   ", version: d.version})).status, 400);
  assert.equal(
    (
      await alice.call("/feedback/" + feedbackId + "/status", "PATCH", {
        status: "closed",
        version: d.version,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await root.call("/feedback/" + feedbackId + "/status", "PATCH", {
        status: "closed",
        version: d.version,
      })
    ).status,
    200,
  );
  d = (await alice.call("/feedback/" + feedbackId)).data;
  assert.equal(
    (
      await alice.call("/feedback/" + feedbackId + "/messages", "POST", {
        content: "再补充一下，我是在手机浏览器里遇到这个问题。",
        version: d.version,
      })
    ).status,
    200,
  );
  d = (await root.call("/feedback/" + feedbackId)).data;
  assert.equal(d.status, "open");
  assert.equal(d.messages.length, 3);
  assert.equal(d.notifications.length, 2);
});
test("mail failures retain feedback, retry durably, and missing SMTP leaves notifications queued", async () => {
  const broken = createFeedbackMailWorker(db, async () => {
    throw Error("SMTP unavailable");
  });
  let job = (
    await root.call("/feedback/" + feedbackId)
  ).data.notifications.find((n) => n.status === "queued");
  const disabled = createFeedbackMailWorker(db, null);
  assert.equal(await disabled.runOnce(), false);
  for (let i = 0; i < 5; i++) {
    await db
      .prepare("UPDATE feedback_notifications SET next_attempt=0 WHERE id=?")
      .run(job.id);
    assert.equal(await broken.runOnce(), true);
  }
  job = (await root.call("/feedback/" + feedbackId)).data.notifications.find(
    (n) => n.id === job.id,
  );
  assert.equal(job.status, "failed");
  assert.equal(job.attempts, 5);
  assert.equal(
    (
      await alice.call(
        `/feedback/${feedbackId}/notifications/${job.id}/retry`,
        "POST",
        {},
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await root.call(
        `/feedback/${feedbackId}/notifications/${job.id}/retry`,
        "POST",
        {},
      )
    ).status,
    200,
  );
  await app.locals.feedbackMail.runOnce();
  assert.equal(
    (await root.call("/feedback/" + feedbackId)).data.notifications.find(
      (n) => n.id === job.id,
    ).status,
    "sent",
  );
});
test("feedback permission is independently assignable and grants no content or delegation access", async () => {
  const target = await db
    .prepare("SELECT * FROM users WHERE email=?")
    .get("bob@163.com");
  assert.equal(
    (
      await root.call("/admin/users/" + target.id + "/permissions", "PUT", {
        permissions: ["feedback"],
      })
    ).status,
    200,
  );
  await bob.call("/login", "POST", { email: target.email, password: PASSWORD });
  assert.equal((await bob.call("/feedback?scope=admin")).status, 200);
  assert.equal(
    (
      await bob.call("/admin/users/" + target.id + "/permissions", "PUT", {
        permissions: ["content"],
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await bob.call(
        "/feedback/" + feedbackId + "/messages?scope=admin",
        "POST",
        {
          content: "我们已经记录问题，将继续跟进处理进度。",
          version: (await bob.call("/feedback/" + feedbackId)).data.version,
        },
      )
    ).status,
    200,
  );
});
test("SSE pushes new feedback after commit and invalidates a revoked administrator connection", async () => {
  const abort = new AbortController();
  const response = await fetch(base + "/feedback/events?scope=admin", {
    headers: { Cookie: bob.cookie },
    signal: abort.signal,
  });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  let buffer = "";
  async function event(name) {
    const deadline = AbortSignal.timeout(6500);
    while (!buffer.includes("event: " + name)) {
      const part = await Promise.race([
        reader.read(),
        new Promise((_, reject) =>
          deadline.addEventListener(
            "abort",
            () => reject(Error("SSE timeout")),
            { once: true },
          ),
        ),
      ]);
      if (part.done) throw Error("Stream ended before " + name);
      buffer += new TextDecoder().decode(part.value);
    }
    buffer = "";
  }
  try {
    await event("ready");
    await alice.call("/feedback", "POST", {
      title: "页面建议",
      category: "idea",
      content: "希望在提示词预览里面增加清晰的返回入口。",
    });
    await event("changed");
    const target = (await bob.call("/session")).data.user;
    await root.call("/admin/users/" + target.id + "/permissions", "PUT", {
      permissions: [],
    });
    await event("expired");
  } finally {
    abort.abort();
    await reader.cancel().catch(() => {});
  }
});

test("concurrent feedback submissions cannot exceed the per-user hourly limit", async () => {
  const visitor = client();
  await register(visitor, "feedback-limit@example.com", "限流");
  const results = await Promise.all(Array.from({ length: 7 }, (_, i) => visitor.call("/feedback", "POST", {
    title: "并发反馈" + i,
    category: "issue",
    content: "测试同一用户并发提交时仍然遵守每小时次数限制。",
  })));
  assert.equal(results.filter(r => r.status === 201).length, 5);
  assert.equal(results.filter(r => r.status === 429).length, 2);
  assert.equal((await visitor.call("/feedback")).data.total, 5);
});
