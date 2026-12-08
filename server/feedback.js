import { randomUUID } from "node:crypto";
import { z } from "zod";
import { hasPermission } from "./permissions.js";
export const FEEDBACK_RECIPIENT = "3508044910@qq.com";
const stamp = () => new Date().toISOString();
const bodySchema = z.string().trim().min(10).max(5000);
export function mountFeedback(
  app,
  { db, requireUser, requirePermission, audit, mailConfigured },
) {
  const streams = new Set(),
    counts = new Map();
  const manager = (req) => hasPermission(req.user, "feedback");
  const get = async (req, id, lock = false) => {
    const row = await db
      .prepare(
        "SELECT * FROM feedback WHERE id=?" + (lock ? " FOR UPDATE" : ""),
      )
      .get(id);
    if (!row || (!manager(req) && row.user_id !== req.user.id)) {
      const e = new Error("反馈不存在或无权查看");
      e.status = 404;
      throw e;
    }
    return row;
  };
  const event = async (f) =>
    db
      .prepare(
        "INSERT INTO feedback_events(feedback_id,user_id,created) VALUES (?,?,?)",
      )
      .run(f.id, f.user_id, stamp());
  async function message(f, user, content, kind) {
    const id = randomUUID();
    await db
      .prepare(
        "INSERT INTO feedback_messages(id,feedback_id,author_id,author_name,kind,content,created) VALUES (?,?,?,?,?,?,?)",
      )
      .run(id, f.id, user.id, user.name, kind, content, stamp());
    if (kind === "user")
      await db
        .prepare(
          "INSERT INTO feedback_notifications(id,feedback_id,message_id,created) VALUES (?,?,?,?)",
        )
        .run(randomUUID(), f.id, id, stamp());
    await event(f);
    return id;
  }
  async function throttle(req, action, max) {
    await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
    const row = await db
      .prepare(
        "SELECT COUNT(*) AS count FROM audit WHERE actor=? AND action=? AND created>=?",
      )
      .get(req.user.id, action, new Date(Date.now() - 3600000).toISOString());
    if (row.count >= max) {
      const e = new Error("本小时提交次数较多，请稍后再试");
      e.status = 429;
      throw e;
    }
  }
  app.get("/api/feedback/config", requireUser, (req, res) =>
    res.json({
      emailConfigured: mailConfigured,
      recipient: manager(req) ? FEEDBACK_RECIPIENT : undefined,
    }),
  );
  app.post("/api/feedback", requireUser, async (req, res) => {
    const data = z
      .object({
        title: z.string().trim().min(2).max(100),
        category: z.enum(["issue", "idea", "other"]),
        content: bodySchema,
      })
      .parse(req.body);
    await throttle(req, "feedback-create", 5);
    const f = { id: randomUUID(), user_id: req.user.id };
    await db
      .prepare(
        "INSERT INTO feedback(id,user_id,title,category,created,updated) VALUES (?,?,?,?,?,?)",
      )
      .run(f.id, f.user_id, data.title, data.category, stamp(), stamp());
    await message(f, req.user, data.content, "user");
    await audit(req, "feedback-create", f.id);
    res.status(201).json({ id: f.id });
  });
  app.get("/api/feedback", requireUser, async (req, res) => {
    const admin = req.query.scope === "admin";
    if (admin && !manager(req))
      return res.status(403).json({ error: "无反馈管理权限" });
    const clauses = [],
      params = [];
    if (!admin) {
      clauses.push("f.user_id=?");
      params.push(req.user.id);
    }
    if (req.query.status) {
      clauses.push("f.status=?");
      params.push(
        z.enum(["open", "replied", "closed"]).parse(req.query.status),
      );
    }
    const where = clauses.length ? " WHERE " + clauses.join(" AND ") : "";
    const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(100000)
        .catch(1)
        .parse(req.query.page),
      offset = (page - 1) * 20;
    const total = (
      await db
        .prepare("SELECT COUNT(*) AS count FROM feedback f" + where)
        .get(...params)
    ).count;
    const items = await db
      .prepare(
        "SELECT f.*,u.name AS user_name FROM feedback f JOIN users u ON u.id=f.user_id" +
          where +
          " ORDER BY f.updated DESC,f.id LIMIT 20 OFFSET " +
          offset,
      )
      .all(...params);
    const openCount = (
      await db
        .prepare(
          "SELECT COUNT(*) AS count FROM feedback f WHERE f.status='open'" +
            (admin ? "" : " AND f.user_id=?"),
        )
        .get(...(admin ? [] : [req.user.id]))
    ).count;
    res.json({ items, total, page, openCount });
  });
  // Cookie authenticated SSE. Revalidate session/permission before every emission.
  app.get("/api/feedback/events", requireUser, async (req, res) => {
    if ((counts.get(req.user.id) || 0) >= 3)
      return res.status(429).json({ error: "实时连接过多，请关闭重复页面" });
    const admin = req.query.scope === "admin";
    if (admin && !manager(req))
      return res.status(403).json({ error: "无反馈管理权限" });
    let cursor = Number(
        (await db.prepare("SELECT MAX(id) AS id FROM feedback_events").get())
          .id || 0,
      ),
      busy = false,
      closed = false;
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    res.write("retry: 3000\nevent: ready\ndata: {}\n\n");
    counts.set(req.user.id, (counts.get(req.user.id) || 0) + 1);
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      streams.delete(close);
      const remaining = (counts.get(req.user.id) || 1) - 1;
      if (remaining > 0) counts.set(req.user.id, remaining);
      else counts.delete(req.user.id);
      res.end();
    };
    const timer = setInterval(async () => {
      if (busy || closed) return;
      busy = true;
      try {
        const current = await db
          .prepare(
            "SELECT u.role,u.permissions,u.must_change FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?",
          )
          .get(req.session.token, Date.now());
        if (
          !current ||
          current.must_change ||
          (admin &&
            !hasPermission(
              { ...current, permissions: JSON.parse(current.permissions) },
              "feedback",
            ))
        ) {
          res.write("event: expired\ndata: {}\n\n");
          close();
          return;
        }
        const events = await db
          .prepare(
            "SELECT id FROM feedback_events WHERE id>?" +
              (admin ? "" : " AND user_id=?") +
              " ORDER BY id LIMIT 100",
          )
          .all(cursor, ...(admin ? [] : [req.user.id]));
        if (closed) return;
        if (events.length) {
          cursor = Number(events.at(-1).id);
          res.write("event: changed\ndata: {}\n\n");
        } else res.write(": heartbeat\n\n");
      } catch {
        if (!closed) close();
      } finally {
        busy = false;
      }
    }, 1500);
    streams.add(close);
    res.on("close", close);
  });
  app.get("/api/feedback/:id", requireUser, async (req, res) => {
    const f = await get(req, req.params.id);
    const messages = await db
      .prepare(
        "SELECT id,author_name,kind,content,created FROM feedback_messages WHERE feedback_id=? ORDER BY created,id",
      )
      .all(f.id);
    const notifications = manager(req)
      ? await db
          .prepare(
            "SELECT id,status,attempts,error_note,sent_at,created FROM feedback_notifications WHERE feedback_id=? ORDER BY created",
          )
          .all(f.id)
      : undefined;
    res.json({ ...f, messages, notifications });
  });
  app.post("/api/feedback/:id/messages", requireUser, async (req, res) => {
    const { content, version } = z
      .object({ content: z.string().trim().min(1).max(5000), version: z.number().int() })
      .parse(req.body);
    await throttle(req, "feedback-message", 20);
    const f = await get(req, req.params.id, true);
    if (f.version !== version)
      return res
        .status(409)
        .json({ error: "反馈已有更新，请刷新后重试，输入内容已保留" });
    const admin = manager(req) && req.query.scope === "admin";
    if (!admin && f.user_id !== req.user.id)
      return res.status(403).json({ error: "请从反馈管理入口回复" });
    await message(f, req.user, content, admin ? "admin" : "user");
    await db
      .prepare(
        "UPDATE feedback SET status=?,version=version+1,updated=? WHERE id=?",
      )
      .run(admin ? "replied" : "open", stamp(), f.id);
    await audit(req, "feedback-message", f.id);
    res.json({ ok: true });
  });
  app.patch(
    "/api/feedback/:id/status",
    requireUser,
    requirePermission("feedback"),
    async (req, res) => {
      const { status, version } = z
          .object({
            status: z.enum(["open", "closed"]),
            version: z.number().int(),
          })
          .parse(req.body),
        f = await get(req, req.params.id, true);
      if (f.version !== version)
        return res.status(409).json({ error: "反馈已有更新，请刷新后重试" });
      await db
        .prepare(
          "UPDATE feedback SET status=?,version=version+1,updated=? WHERE id=?",
        )
        .run(status, stamp(), f.id);
      await event(f);
      await audit(req, "feedback-status", f.id);
      res.json({ ok: true });
    },
  );
  app.post(
    "/api/feedback/:id/notifications/:notification/retry",
    requireUser,
    requirePermission("feedback"),
    async (req, res) => {
      const f = await get(req, req.params.id, true);
      const result = await db
        .prepare(
          "UPDATE feedback_notifications SET status='queued',attempts=0,next_attempt=0,error_note='' WHERE id=? AND feedback_id=? AND status='failed'",
        )
        .run(req.params.notification, req.params.id);
      if (!result.affectedRows)
        return res.status(409).json({ error: "只能重试已失败的通知" });
      await event(f);
      await audit(req, "feedback-mail-retry", req.params.id);
      res.json({ ok: true });
    },
  );
  return {
    closeStreams() {
      for (const close of [...streams]) close();
    },
  };
}
