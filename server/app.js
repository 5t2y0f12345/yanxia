import { createHttpPolicy } from "./http-policy.js";
import { mountFeedback } from "./feedback.js";
import { createFeedbackMailWorker } from "./feedback-mail.js";
import { createDeepseekProvider } from "./moderation/deepseek.js";
import { createModerationService } from "./moderation/service.js";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { openDatabase, transactionalRoutes } from "./db.js";
import { hashToken, newToken } from "./auth.js";
import { hasPermission, publicUser } from "./permissions.js";
import { createMailer } from "./mail.js";
import { mountAccounts } from "./accounts.js";
const promptSchema = z.object({
  title: z.string().trim().min(2).max(100),
  summary: z.string().trim().min(5).max(300),
  category: z.string().max(60),
  tool: z.enum(["通用对话", "图像", "视频", "音频"]),
  domain: z.enum([
    "通用",
    "校园",
    "内容创作",
    "电商",
    "产品设计",
    "职场",
    "生活",
  ]),
  tags: z.array(z.string().trim().min(1).max(20)).max(8),
  content: z.string().trim().min(10).max(20000),
  basis: z.string().max(5000).default(""),
  example: z.string().max(5000).default(""),
  sourceType: z.enum(["original", "reference"]),
  sourceAuthor: z.string().trim().max(100).default(""),
  sourceUrl: z
    .union([
      z.literal(""),
      z
        .url()
        .max(1000)
        .refine((v) => /^https?:\/\//i.test(v)),
    ])
    .default(""),
  sourceNote: z.string().trim().max(2000).default(""),
  allowMinorEdits: z.boolean().default(true),
});
const now = () => new Date().toISOString();
export async function createApp({
  database = process.env.MYSQL_DATABASE || "yanxia",
  staticPath = resolve("dist"),
  test = false,
  mailer = createMailer(),
  reviewer = createDeepseekProvider(),
  httpPolicy = createHttpPolicy(),
} = {}) {
  const db = await openDatabase({ database }),
    app = express();
  transactionalRoutes(app, db);
  const moderation = createModerationService(db, reviewer);
  app.disable("x-powered-by");
  if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "script-src": ["'self'"],
          "style-src": ["'self'", "'unsafe-inline'"],
          "img-src": ["'self'", "data:"],
          "connect-src": ["'self'"],
          "object-src": ["'none'"],
          "frame-ancestors": ["'none'"],
        },
      },
    }),
  );
  app.use("/api", httpPolicy.middleware);
  app.use(
    express.json({
      limit: "128kb",
    }),
  );
  if (!test)
    app.use(
      "/api",
      rateLimit({
        windowMs: 60000,
        limit: 240,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: {
          error: "请求过于频繁，请稍后重试",
        },
      }),
    );
  app.use("/api", async (req, res, next) => {
    const raw = (req.headers.cookie || "")
      .split(";")
      .map((v) => v.trim())
      .find((v) => v.startsWith("yanxia_session="))
      ?.slice(15);
    if (raw) {
      const s = await db
        .prepare(
          "SELECT s.*,u.name,u.email,u.role,u.permissions,u.must_change FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?",
        )
        .get(hashToken(raw), Date.now());
      if (s) {
        req.session = s;
        req.user = publicUser({
          ...s,
          id: s.user_id,
        });
      }
    }
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      if (req.headers["x-requested-with"] !== "yanxia")
        return res.status(403).json({
          error: "请求校验失败",
        });
      if (req.user && req.headers["x-csrf-token"] !== req.session.csrf)
        return res.status(403).json({
          error: "会话校验失败，请刷新重试",
        });
    }
    if (
      req.user?.mustChangePassword &&
      !["/session", "/auth/password", "/logout", "/auth/config"].includes(
        req.path,
      )
    )
      return res.status(403).json({
        error: "请先修改初始化密码",
      });
    next();
  });
  const requireUser = (req, res, next) =>
    req.user
      ? next()
      : res.status(401).json({
          error: "请先登录",
        });
  const requirePermission = (key) => (req, res, next) =>
    hasPermission(req.user, key)
      ? next()
      : res.status(403).json({
          error: "你没有此操作的管理权限",
        });
  const audit = async (req, action, id) =>
    await db
      .prepare(
        "INSERT INTO audit(actor,action,target,created) VALUES (?,?,?,?)",
      )
      .run(req.user?.id || null, action, id, now());
  const revision = async (req, p) =>
    await db
      .prepare(
        "INSERT INTO revisions(prompt_id,data,status,version,actor,created) VALUES (?,?,?,?,?,?)",
      )
      .run(p.id, p.data, p.status, p.version, req.user.id, now());
  const get = async (id) =>
    await db.prepare("SELECT * FROM prompts WHERE id=?").get(id);
  const canSee = (req, p) =>
    p &&
    (p.status === "published" ||
      p.owner_id === req.user?.id ||
      (!p.owner_id && hasPermission(req.user, "content")) ||
      (p.status === "pending" && hasPermission(req.user, "review")) ||
      req.user?.role === "superadmin");
  const canEdit = (req, p) =>
    p &&
    (p.owner_id === req.user?.id ||
      (!p.owner_id && hasPermission(req.user, "content")) ||
      req.user?.role === "superadmin");
  const serialize = async (p, user) => {
    const data = JSON.parse(p.data);
    delete data.sourceId;
    const lastJob =
      p.owner_id === user?.id || hasPermission(user, "review")
        ? await db
            .prepare(
              "SELECT status,outcome,note FROM moderation_jobs WHERE prompt_id=? ORDER BY created DESC LIMIT 1",
            )
            .get(p.id)
        : null;
    return {
      ...data,
      id: p.id,
      status: p.status,
      version: p.version,
      created: p.created,
      updated: p.updated,
      copies: p.copies,
      owned: !!user && p.owner_id === user.id,
      reviewStage:
        lastJob?.status === "queued" || lastJob?.status === "running"
          ? "ai"
          : lastJob?.outcome || "",
      reviewNote:
        p.owner_id === user?.id ||
        hasPermission(user, "review") ||
        user?.role === "superadmin"
          ? p.review_note
          : "",
      ...(user
        ? {
            favorite: !!(await db
              .prepare(
                "SELECT 1 FROM favorites WHERE user_id=? AND prompt_id=?",
              )
              .get(user.id, p.id)),
          }
        : {
            favorite: false,
          }),
    };
  };
  const beginSession = async (res, user) => {
    const token = newToken(),
      csrf = newToken();
    await db.prepare("DELETE FROM sessions WHERE expires<?").run(Date.now());
    await db
      .prepare("INSERT INTO sessions VALUES (?,?,?,?)")
      .run(hashToken(token), user.id, csrf, Date.now() + 7 * 86400000);
    res.cookie("yanxia_session", token, {
      ...httpPolicy.cookie,
      maxAge: 7 * 86400000,
    });
    return csrf;
  };
  const authLimit = test
    ? (req, res, next) => next()
    : rateLimit({
        windowMs: 15 * 60000,
        limit: 15,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: {
          error: "登录尝试过多，请 15 分钟后重试",
        },
      });
  app.get("/api/health", (req, res) =>
    res.json({
      ok: true,
    }),
  );
  app.get("/api/session", (req, res) =>
    res.json({
      user: req.user || null,
      csrf: req.session?.csrf || null,
    }),
  );
  mountAccounts(app, {
    db,
    mailer,
    test,
    beginSession,
    requireUser,
    audit,
    cookieOptions: httpPolicy.cookie,
  });
  app.post("/api/logout", requireUser, async (req, res) => {
    await db
      .prepare("DELETE FROM sessions WHERE token=?")
      .run(req.session.token);
    res.clearCookie("yanxia_session", httpPolicy.cookie);
    res.json({
      ok: true,
    });
  });
  app.get("/api/categories", async (req, res) =>
    res.json(
      await db
        .prepare(
          "SELECT id,name,group_name as groupName,icon,position FROM categories ORDER BY position",
        )
        .all(),
    ),
  );
  app.get("/api/prompts", async (req, res) => {
    const scope = req.query.scope || "public";
    if (!["public", "mine", "favorites", "admin"].includes(scope))
      return res.status(400).json({
        error: "无效范围",
      });
    if (scope !== "public" && !req.user)
      return res.status(401).json({
        error: "请先登录",
      });
    if (scope === "admin" && !["admin", "superadmin"].includes(req.user.role))
      return res.status(403).json({
        error: "需要管理员权限",
      });
    let rows =
      scope === "public"
        ? await db
            .prepare("SELECT * FROM prompts WHERE status='published'")
            .all()
        : scope === "mine"
          ? await db
              .prepare(
                "SELECT * FROM prompts WHERE owner_id=? AND status!='trashed'",
              )
              .all(req.user.id)
          : scope === "favorites"
            ? await db
                .prepare(
                  "SELECT p.*, f.folder FROM prompts p JOIN favorites f ON f.prompt_id=p.id WHERE f.user_id=?",
                )
                .all(req.user.id)
            : await db.prepare("SELECT * FROM prompts").all();
    if (scope === "admin") rows = rows.filter((p) => canSee(req, p));
    if (scope === "admin" && req.query.publicOnly === "1")
      rows = rows.filter((p) => !p.owner_id && p.status !== "trashed");
    if (req.query.submitted === "1")
      rows = rows.filter((p) =>
        ["pending", "approved", "rejected"].includes(p.status),
      );
    let items = await Promise.all(
      rows.map(async (p) =>
        scope === "favorites" && !canSee(req, p)
          ? {
              id: p.id,
              title: "内容已不可用",
              status: "unavailable",
              favorite: true,
              folder: p.folder,
            }
          : {
              ...(await serialize(p, req.user)),
              folder: p.folder,
            },
      ),
    );
    if (req.query.q) {
      const q = String(req.query.q).slice(0, 100).toLowerCase();
      items = items.filter((p) =>
        [p.title, p.summary, p.content, ...(p.tags || [])]
          .join(" ")
          .toLowerCase()
          .includes(q),
      );
    }
    for (const field of ["category", "tool", "domain", "status", "folder"])
      if (req.query[field])
        items = items.filter((p) => p[field] === req.query[field]);
    const sort = req.query.sort;
    items.sort(
      sort === "popular"
        ? (a, b) => (b.copies || 0) - (a.copies || 0)
        : sort === "newest"
          ? (a, b) => (b.updated || "").localeCompare(a.updated || "")
          : () => 0,
    );
    const total = items.length,
      page = Math.max(1, Number(req.query.page) || 1),
      limit = Math.min(100, Math.max(1, Number(req.query.limit) || 12));
    res.json({
      items: items.slice((page - 1) * limit, page * limit),
      total,
      page,
      limit,
    });
  });
  app.get("/api/counts", async (req, res) => {
    const scope = String(req.query.scope || "public");
    if (!["public", "mine", "favorites"].includes(scope))
      return res.status(400).json({
        error: "无效范围",
      });
    if (scope !== "public" && !req.user)
      return res.status(401).json({
        error: "请先登录",
      });
    let rows =
      scope === "public"
        ? await db
            .prepare("SELECT * FROM prompts WHERE status='published'")
            .all()
        : scope === "mine"
          ? await db
              .prepare(
                "SELECT * FROM prompts WHERE owner_id=? AND status!='trashed'",
              )
              .all(req.user.id)
          : await db
              .prepare(
                "SELECT p.* FROM prompts p JOIN favorites f ON p.id=f.prompt_id WHERE f.user_id=?",
              )
              .all(req.user.id);
    rows = rows.filter((p) => canSee(req, p));
    if (req.query.submitted === "1")
      rows = rows.filter((p) =>
        ["pending", "approved", "rejected"].includes(p.status),
      );
    const counts = {};
    for (const p of rows) {
      const cat = JSON.parse(p.data).category;
      counts[cat] = (counts[cat] || 0) + 1;
    }
    res.json({
      total: rows.length,
      categories: counts,
    });
  });
  app.get("/api/prompts/:id", async (req, res) => {
    const p = await get(req.params.id);
    if (!canSee(req, p))
      return res.status(404).json({
        error: "提示词不存在或暂无访问权限",
      });
    res.json(await serialize(p, req.user));
  });
  const validateCategory = async (data) => {
    if (
      !(await db
        .prepare("SELECT 1 FROM categories WHERE id=?")
        .get(data.category))
    ) {
      const e = new Error("请选择有效的场景");
      e.status = 400;
      throw e;
    }
  };
  app.post("/api/prompts", requireUser, async (req, res) => {
    const data = promptSchema.parse(req.body);
    await validateCategory(data);
    const id = randomUUID();
    await db
      .prepare(
        "INSERT INTO prompts(id,owner_id,data,status,review_note,created,updated) VALUES (?,?,?,?,'',?,?)",
      )
      .run(id, req.user.id, JSON.stringify(data), "draft", now(), now());
    await audit(req, "create", id);
    res.status(201).json(await serialize(await get(id), req.user));
  });
  app.put("/api/prompts/:id", requireUser, async (req, res) => {
    const p = await get(req.params.id);
    if (!canEdit(req, p))
      return res.status(404).json({
        error: "提示词不存在或无编辑权限",
      });
    if (p.status === "trashed")
      return res.status(409).json({
        error: "请先从回收站恢复",
      });
    if (Number(req.body.version) !== p.version)
      return res.status(409).json({
        error: "内容已更新，请重新打开后编辑",
      });
    const data = promptSchema.parse(req.body);
    await validateCategory(data);
    const old = JSON.parse(p.data);
    if (old.sourceId) data.sourceId = old.sourceId;
    try {
      await revision(req, p);
      await db
        .prepare(
          "UPDATE prompts SET data=?,status=?,version=version+1,updated=?,review_note=? WHERE id=?",
        )
        .run(
          JSON.stringify(data),
          p.owner_id ? "draft" : p.status,
          now(),
          "",
          p.id,
        );
      await audit(req, "edit", p.id);
    } catch (e) {
      throw e;
    }
    res.json(await serialize(await get(p.id), req.user));
  });
  app.post("/api/prompts/:id/submit", requireUser, async (req, res) => {
    const p = await get(req.params.id);
    if (!p || p.owner_id !== req.user.id)
      return res.status(404).json({
        error: "仅可投稿自己的提示词",
      });
    if (!["draft", "rejected", "approved"].includes(p.status))
      return res.status(409).json({
        error: "当前状态无法投稿",
      });
    if (
      req.body.version !== undefined &&
      Number(req.body.version) !== p.version
    )
      return res.status(409).json({
        error: "稿件已修改，请重新打开后投稿",
      });
    await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
    const recent = await db
      .prepare(
        "SELECT COUNT(*) as count FROM audit WHERE actor=? AND action='submit' AND created>=?",
      )
      .get(req.user.id, new Date(Date.now() - 3600000).toISOString());
    if (recent.count >= 10)
      return res
        .status(429)
        .json({ error: "每小时最多投稿 10 次，请稍后重试" });
    const d = JSON.parse(p.data);
    d.sourceAuthor = d.sourceAuthor.trim() || "佚名";
    d.sourceNote = d.sourceNote.trim() || "未提供出处";
    await revision(req, p);
    await db
      .prepare(
        "UPDATE prompts SET data=?,status='pending',review_note='',version=version+1,updated=? WHERE id=?",
      )
      .run(JSON.stringify(d), now(), p.id);
    await audit(req, "submit", p.id);
    await moderation.enqueue(await get(p.id));
    res.json(await serialize(await get(p.id), req.user));
  });
  app.post(
    "/api/prompts/:id/review",
    requireUser,
    requirePermission("review"),
    async (req, res) => {
      const {
        action,
        note = "",
        version,
      } = z
        .object({
          action: z.enum(["approve", "reject"]),
          note: z.string().max(1000).optional(),
          version: z.number(),
        })
        .parse(req.body);
      const p = await get(req.params.id);
      if (!p || p.status !== "pending" || p.version !== version)
        return res.status(409).json({
          error: "投稿状态已变化，请刷新后重试",
        });
      if (action === "reject" && !note.trim())
        return res.status(400).json({
          error: "请填写退回原因",
        });
      const data = JSON.parse(p.data);
      try {
        await revision(req, p);
        if (action === "approve") {
          const published = await db
            .prepare(
              "SELECT * FROM prompts WHERE owner_id IS NULL AND source_id=?",
            )
            .get(p.id);
          const snapshot = JSON.stringify({
            ...data,
            sourceId: p.id,
          });
          if (published) {
            await revision(req, published);
            await db
              .prepare(
                "UPDATE prompts SET data=?,status='published',version=version+1,updated=? WHERE id=?",
              )
              .run(snapshot, now(), published.id);
          } else
            await db
              .prepare(
                "INSERT INTO prompts(id,data,status,review_note,created,updated) VALUES (?,?,?,'',?,?)",
              )
              .run(randomUUID(), snapshot, "published", now(), now());
        }
        await db
          .prepare(
            "UPDATE prompts SET status=?,review_note=?,version=version+1,updated=? WHERE id=?",
          )
          .run(
            action === "approve" ? "approved" : "rejected",
            note,
            now(),
            p.id,
          );
        await audit(req, action, p.id);
      } catch (e) {
        throw e;
      }
      res.json({
        ok: true,
      });
    },
  );
  app.post(
    "/api/prompts/:id/status",
    requireUser,
    requirePermission("content"),
    async (req, res) => {
      const p = await get(req.params.id),
        status = z.enum(["published", "archived"]).parse(req.body.status);
      if (!p || p.owner_id || p.status === "trashed")
        return res.status(400).json({
          error: "只能上下架公共库内容",
        });
      await revision(req, p);
      await db
        .prepare(
          "UPDATE prompts SET status=?,version=version+1,updated=? WHERE id=?",
        )
        .run(status, now(), p.id);
      await audit(req, status, p.id);
      res.json({
        ok: true,
      });
    },
  );
  app.delete("/api/prompts/:id", requireUser, async (req, res) => {
    const p = await get(req.params.id);
    if (!canEdit(req, p))
      return res.status(404).json({
        error: "无删除权限",
      });
    if (p.status !== "trashed") {
      await revision(req, p);
      await db
        .prepare(
          "UPDATE prompts SET previous_status=status,status='trashed',version=version+1,updated=? WHERE id=?",
        )
        .run(now(), p.id);
      await audit(req, "trash", p.id);
    }
    res.json({
      ok: true,
    });
  });
  app.post(
    "/api/prompts/:id/restore",
    requireUser,
    requirePermission("content"),
    async (req, res) => {
      const p = await get(req.params.id);
      if (!canEdit(req, p) || p.status !== "trashed")
        return res.status(404).json({
          error: "回收站中没有该内容",
        });
      await db
        .prepare(
          "UPDATE prompts SET status=?,version=version+1,updated=? WHERE id=?",
        )
        .run(p.owner_id ? "draft" : "archived", now(), p.id);
      await audit(req, "restore", p.id);
      res.json({
        ok: true,
      });
    },
  );
  app.get("/api/prompts/:id/history", requireUser, async (req, res) => {
    const p = await get(req.params.id);
    if (!canEdit(req, p))
      return res.status(404).json({
        error: "无查看权限",
      });
    res.json(
      (
        await db
          .prepare(
            "SELECT id,version,status,created,data FROM revisions WHERE prompt_id=? ORDER BY id DESC LIMIT 30",
          )
          .all(p.id)
      ).map((r) => ({
        ...r,
        data: JSON.parse(r.data),
      })),
    );
  });
  app.post(
    "/api/prompts/:id/revert",
    requireUser,
    requirePermission("content"),
    async (req, res) => {
      const p = await get(req.params.id),
        r = await db
          .prepare("SELECT * FROM revisions WHERE id=? AND prompt_id=?")
          .get(Number(req.body.revisionId), req.params.id);
      if (!canEdit(req, p) || !r)
        return res.status(404).json({
          error: "历史版本不存在",
        });
      if (Number(req.body.version) !== p.version || p.status === "trashed")
        return res.status(409).json({
          error: "内容状态已改变，请刷新",
        });
      await revision(req, p);
      await db
        .prepare(
          "UPDATE prompts SET data=?,status=?,version=version+1,updated=? WHERE id=?",
        )
        .run(r.data, p.owner_id ? "draft" : "archived", now(), p.id);
      await audit(req, "revert", p.id);
      res.json({
        ok: true,
      });
    },
  );
  app.put("/api/favorites/:id", requireUser, async (req, res) => {
    const p = await get(req.params.id);
    if (!canSee(req, p))
      return res.status(404).json({
        error: "内容已不可用",
      });
    const folder = z
      .string()
      .trim()
      .min(1)
      .max(40)
      .parse(req.body.folder || "默认收藏");
    await db
      .prepare(
        "INSERT INTO favorites VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE folder=VALUES(folder)",
      )
      .run(req.user.id, p.id, folder, now());
    res.json({
      ok: true,
    });
  });
  app.delete("/api/favorites/:id", requireUser, async (req, res) => {
    await db
      .prepare("DELETE FROM favorites WHERE user_id=? AND prompt_id=?")
      .run(req.user.id, req.params.id);
    res.json({
      ok: true,
    });
  });
  app.get("/api/folders", requireUser, async (req, res) =>
    res.json(
      await db
        .prepare(
          "SELECT folder,COUNT(*) as count FROM favorites WHERE user_id=? GROUP BY folder",
        )
        .all(req.user.id),
    ),
  );
  const copyLimit = test
    ? (req, res, next) => next()
    : rateLimit({
        windowMs: 60000,
        limit: 30,
        legacyHeaders: false,
        standardHeaders: "draft-8",
        message: {
          error: "操作过于频繁",
        },
      });
  app.post("/api/prompts/:id/copy", copyLimit, async (req, res) => {
    const p = await get(req.params.id);
    if (!canSee(req, p))
      return res.status(404).json({
        error: "无访问权限",
      });
    await db.prepare("UPDATE prompts SET copies=copies+1 WHERE id=?").run(p.id);
    res.json({
      ok: true,
    });
  });
  app.get("/api/export", requireUser, async (req, res) => {
    const items = await Promise.all(
      (
        await db
          .prepare(
            "SELECT * FROM prompts WHERE owner_id=? AND status!='trashed'",
          )
          .all(req.user.id)
      ).map(async (p) => await serialize(p, req.user)),
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="yanxia-prompts.json"',
    );
    res.json({
      format: "yanxia-v1",
      exportedAt: now(),
      prompts: items,
    });
  });
  app.get(
    "/api/admin/audit",
    requireUser,
    requirePermission("audit"),
    async (req, res) =>
      res.json(
        await db
          .prepare(
            "SELECT a.*,u.name FROM audit a LEFT JOIN users u ON u.id=a.actor ORDER BY a.id DESC LIMIT 100",
          )
          .all(),
      ),
  );
  app.get(
    "/api/admin/users",
    requireUser,
    requirePermission("users"),
    async (req, res) =>
      res.json(
        (
          await db
            .prepare(
              "SELECT id,name,email,role,permissions,created FROM users ORDER BY created DESC LIMIT 200",
            )
            .all()
        ).map((u) => ({
          ...u,
          permissions: JSON.parse(u.permissions || "[]"),
        })),
      ),
  );
  app.post(
    "/api/categories",
    requireUser,
    requirePermission("categories"),
    async (req, res) => {
      const v = z
        .object({
          name: z.string().trim().min(2).max(20),
          groupName: z.string().trim().min(2).max(20),
        })
        .parse(req.body);
      if (await db.prepare("SELECT 1 FROM categories WHERE name=?").get(v.name))
        return res.status(409).json({
          error: "分类名称已存在",
        });
      const id = randomUUID();
      await db
        .prepare("INSERT INTO categories VALUES (?,?,?,?,?)")
        .run(id, v.name, v.groupName, "Sparkles", Date.now());
      await audit(req, "category-create", id);
      res.status(201).json({
        id,
      });
    },
  );
  app.put(
    "/api/categories/:id",
    requireUser,
    requirePermission("categories"),
    async (req, res) => {
      const v = z
        .object({
          name: z.string().trim().min(2).max(20),
          groupName: z.string().trim().min(2).max(20),
        })
        .parse(req.body);
      if (
        !(await db
          .prepare("SELECT 1 FROM categories WHERE id=?")
          .get(req.params.id))
      )
        return res.status(404).json({
          error: "分类不存在",
        });
      if (
        await db
          .prepare("SELECT 1 FROM categories WHERE name=? AND id!=?")
          .get(v.name, req.params.id)
      )
        return res.status(409).json({
          error: "分类名称已存在",
        });
      await db
        .prepare("UPDATE categories SET name=?,group_name=? WHERE id=?")
        .run(v.name, v.groupName, req.params.id);
      await audit(req, "category-edit", req.params.id);
      res.json({
        ok: true,
      });
    },
  );
  app.delete(
    "/api/categories/:id",
    requireUser,
    requirePermission("categories"),
    async (req, res) => {
      if (
        await db
          .prepare(
            "SELECT 1 FROM prompts WHERE JSON_UNQUOTE(JSON_EXTRACT(data,'$.category'))=? LIMIT 1",
          )
          .get(req.params.id)
      )
        return res.status(409).json({
          error: "分类仍有关联内容，请先迁移所有提示词",
        });
      await db.prepare("DELETE FROM categories WHERE id=?").run(req.params.id);
      await audit(req, "category-delete", req.params.id);
      res.json({
        ok: true,
      });
    },
  );
  app.get("/api/review-policy", async (req, res) => {
    const c = await moderation.settings();
    res.json({
      enabled: c.configured && c.mode !== "off",
      provider: "DeepSeek",
      mode: c.mode,
    });
  });
  app.get(
    "/api/admin/ai",
    requireUser,
    requirePermission("review"),
    async (req, res) => res.json(await moderation.settings()),
  );
  app.put("/api/admin/ai", requireUser, async (req, res) => {
    if (req.user.role !== "superadmin")
      return res.status(403).json({ error: "只有最高管理员可以设置自动审核" });
    const mode = z.enum(["auto", "assist", "off"]).parse(req.body.mode);
    await db
      .prepare(
        "INSERT INTO metadata(meta_key,value) VALUES ('ai_review_mode',?) ON DUPLICATE KEY UPDATE value=VALUES(value)",
      )
      .run(mode);
    await audit(req, "ai-settings", mode);
    res.json(await moderation.settings());
  });
  app.get("/api/prompts/:id/reviews", requireUser, async (req, res) => {
    const p = await get(req.params.id);
    if (
      !p ||
      (p.owner_id !== req.user.id && !hasPermission(req.user, "review"))
    )
      return res.status(404).json({ error: "无审核记录访问权限" });
    const rows = await db
      .prepare(
        "SELECT id,snapshot,result,status,outcome,note,model,policy_version,created,updated FROM moderation_jobs WHERE prompt_id=? ORDER BY created DESC LIMIT 20",
      )
      .all(p.id);
    res.json(
      rows.map((r) => ({
        ...r,
        snapshot: JSON.parse(r.snapshot),
        result: r.result ? JSON.parse(r.result) : null,
      })),
    );
  });
  app.post("/api/prompts/:id/appeal", requireUser, async (req, res) => {
    const p = await get(req.params.id);
    if (!p || p.owner_id !== req.user.id || p.status !== "rejected")
      return res.status(409).json({ error: "当前稿件不能申请复核" });
    if (req.body.version !== p.version)
      return res.status(409).json({ error: "稿件状态已更新，请刷新后重试" });
    const note = z.string().trim().min(5).max(1000).parse(req.body.note);
    await revision(req, p);
    await db
      .prepare(
        "UPDATE prompts SET status='pending',review_note=?,version=version+1,updated=? WHERE id=?",
      )
      .run("作者申请人工复核：" + note, now(), p.id);
    await db
      .prepare(
        "INSERT INTO moderation_jobs(id,prompt_id,version,snapshot,status,outcome,note,model,policy_version,created,updated) VALUES (?,?,?,?,'done','manual',?,'human','appeal-v1',?,?)",
      )
      .run(
        randomUUID(),
        p.id,
        p.version + 1,
        p.data,
        "作者申请人工复核：" + note,
        now(),
        now(),
      );
    await audit(req, "appeal", p.id);
    res.json({ ok: true });
  });
  const feedback = mountFeedback(app, {
    db,
    requireUser,
    requirePermission,
    audit,
    mailConfigured: !!mailer,
  });
  const feedbackMail = createFeedbackMailWorker(db, mailer);
  app.locals.feedback = feedback;
  app.locals.feedbackMail = feedbackMail;
  app.use("/api", (req, res) =>
    res.status(404).json({
      error: "接口不存在",
    }),
  );
  app.use(
    express.static(staticPath, {
      index: false,
    }),
  );
  app.get("/{*path}", (req, res) =>
    res.sendFile(resolve(staticPath, "index.html")),
  );
  app.use((err, req, res, next) => {
    if (err.code === "ER_DUP_ENTRY")
      return res
        .status(409)
        .json({ error: "用户名、邮箱或记录已存在，请检查后重试" });
    if (err instanceof z.ZodError)
      return res.status(400).json({
        error: "请检查字段格式与长度",
        fields: err.issues.map((v) => ({
          field: v.path.join("."),
          message: v.message,
        })),
      });
    if (err.type === "entity.parse.failed")
      return res.status(400).json({
        error: "JSON 格式错误",
      });
    if (err.status)
      return res.status(err.status).json({
        error: err.message,
      });
    console.error(err);
    res.status(500).json({
      error: "服务器处理失败，请稍后重试",
    });
  });
  app.locals.db = db;
  app.locals.moderation = moderation;
  return app;
}
