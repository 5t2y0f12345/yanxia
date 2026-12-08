import { usernameSchema, passwordSchema } from "./validation.js";
import {
  randomUUID,
  randomInt,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { hashPassword, verifyPassword, newToken } from "./auth.js";
import { publicUser, permissionDefinitions } from "./permissions.js";
const emailSchema = z
  .string()
  .trim()
  .email()
  .max(200)
  .transform((v) => v.toLowerCase());

export function mountAccounts(
  app,
  { db, mailer, test, beginSession, requireUser, audit, cookieOptions },
) {
  const secret = process.env.OTP_SECRET || newToken();
  const otpHash = (email, purpose, code, salt) =>
    createHmac("sha256", secret)
      .update([email, purpose, code, salt].join(":"))
      .digest("hex");
  const limit = test
    ? (req, res, next) => next()
    : rateLimit({
        windowMs: 15 * 60000,
        limit: 15,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: {
          error: "尝试过多，请 15 分钟后重试",
        },
      });
  const sendLimit = test
    ? (req, res, next) => next()
    : rateLimit({
        windowMs: 15 * 60000,
        limit: 5,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: {
          error: "验证码发送过于频繁，请稍后再试",
        },
      });
  async function consume(email, purpose, code) {
    const item = await db
      .prepare(
        "SELECT * FROM email_codes WHERE email=? AND purpose=? ORDER BY sent DESC LIMIT 1",
      )
      .get(email, purpose);
    if (
      !item ||
      item.consumed ||
      item.expires <= Date.now() ||
      item.attempts >= 5
    )
      return false;
    await db
      .prepare("UPDATE email_codes SET attempts=attempts+1 WHERE id=?")
      .run(item.id);
    if (
      !timingSafeEqual(
        Buffer.from(item.hash, "hex"),
        Buffer.from(otpHash(email, purpose, code, item.salt), "hex"),
      )
    )
      return false;
    await db
      .prepare("UPDATE email_codes SET consumed=1 WHERE id=?")
      .run(item.id);
    return true;
  }
  app.get("/api/auth/config", (req, res) =>
    res.json({
      emailEnabled: !!mailer,
      verificationDigits: 6,
    }),
  );
  app.post("/api/auth/code", sendLimit, async (req, res) => {
    const { email, purpose } = z
      .object({
        email: emailSchema,
        purpose: z.enum(["register", "reset"]),
      })
      .parse(req.body);
    if (!mailer)
      return res.status(503).json({
        error: "验证码邮件服务尚未配置，请联系站点管理员",
      });
    const last = await db
      .prepare(
        "SELECT sent FROM email_codes WHERE email=? ORDER BY sent DESC LIMIT 1",
      )
      .get(email);
    if (last && Date.now() - last.sent < 60000)
      return res.status(429).json({
        error: "请等待 60 秒后再发送验证码",
      });
    const exists = !!(await db
      .prepare("SELECT 1 FROM users WHERE email=?")
      .get(email));
    const code = String(randomInt(100000, 1000000)),
      salt = newToken(),
      id = randomUUID();
    await db
      .prepare("DELETE FROM email_codes WHERE expires<?")
      .run(Date.now() - 86400000);
    await db
      .prepare(
        "INSERT INTO email_codes(id,email,purpose,hash,salt,expires,sent) VALUES (?,?,?,?,?,?,?)",
      )
      .run(
        id,
        email,
        purpose,
        otpHash(email, purpose, code, salt),
        salt,
        Date.now() + 600000,
        Date.now(),
      );
    if (
      (purpose === "register" && !exists) ||
      (purpose === "reset" && exists)
    ) {
      try {
        await mailer({
          email,
          code,
          purpose,
        });
      } catch (e) {
        await db
          .prepare("UPDATE email_codes SET consumed=1 WHERE id=?")
          .run(id);
        console.error("SMTP delivery failed:", e.code || "mail-error");
        return res.status(503).json({
          error: "邮件暂时发送失败，请稍后重试",
        });
      }
    } else
      await db.prepare("UPDATE email_codes SET consumed=1 WHERE id=?").run(id);
    res.json({
      ok: true,
      message:
        "如果邮箱符合条件，六位验证码将发送至该邮箱，请检查收件箱和垃圾邮件。",
    });
  });
  app.post("/api/register", limit, async (req, res) => {
    const v = z
      .object({
        email: emailSchema,
        password: passwordSchema,
        name: usernameSchema,
        code: z.string().regex(/^\d{6}$/),
      })
      .parse(req.body);
    if (!(await consume(v.email, "register", v.code)))
      return res.status(400).json({
        error: "验证码错误、已使用或已过期",
      });
    if (await db.prepare("SELECT 1 FROM users WHERE email=?").get(v.email))
      return res.status(409).json({
        error: "该邮箱已注册，请直接登录",
      });
    const id = randomUUID();
    await db
      .prepare(
        "INSERT INTO users(id,email,name,password,role,permissions,created) VALUES (?,?,?,?,?,'[]',?)",
      )
      .run(
        id,
        v.email,
        v.name,
        hashPassword(v.password),
        "user",
        new Date().toISOString(),
      );
    const user = publicUser(
      await db.prepare("SELECT * FROM users WHERE id=?").get(id),
    );
    res.status(201).json({
      user,
      csrf: await beginSession(res, user),
    });
  });
  app.post("/api/login", limit, async (req, res) => {
    const v = z
      .object({
        email: z.string().trim().min(1).max(200),
        password: passwordSchema,
      })
      .parse(req.body);
    const identity = v.email.trim();
    const u = await db
      .prepare("SELECT * FROM users WHERE email=? OR name=? LIMIT 1")
      .get(identity.toLowerCase(), identity);
    const dummy = "00000000000000000000000000000000:" + "0".repeat(128);
    const valid = verifyPassword(v.password, u?.password || dummy);
    if (!u || !valid)
      return res.status(401).json({
        error: "账号或密码不正确",
      });
    const user = publicUser(u);
    res.json({
      user,
      csrf: await beginSession(res, user),
    });
  });
  app.post("/api/auth/reset", limit, async (req, res) => {
    const v = z
      .object({
        email: emailSchema,
        password: passwordSchema,
        code: z.string().regex(/^\d{6}$/),
      })
      .parse(req.body);
    if (!(await consume(v.email, "reset", v.code)))
      return res.status(400).json({
        error: "验证码错误、已使用或已过期",
      });
    const u = await db
      .prepare("SELECT * FROM users WHERE email=?")
      .get(v.email);
    if (!u)
      return res.status(400).json({
        error: "验证码错误、已使用或已过期",
      });
    try {
      await db
        .prepare("UPDATE users SET password=?,must_change=0 WHERE id=?")
        .run(hashPassword(v.password), u.id);
      await db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
    } catch (e) {
      throw e;
    }
    res.clearCookie("yanxia_session", cookieOptions);
    res.json({
      ok: true,
    });
  });
  app.post("/api/auth/password", requireUser, limit, async (req, res) => {
    const v = z
      .object({
        oldPassword: passwordSchema,
        password: passwordSchema,
      })
      .parse(req.body);
    const u = await db
      .prepare("SELECT * FROM users WHERE id=?")
      .get(req.user.id);
    if (!verifyPassword(v.oldPassword, u.password))
      return res.status(400).json({
        error: "原密码不正确",
      });
    if (v.oldPassword === v.password)
      return res.status(400).json({
        error: "新密码不能与原密码相同",
      });
    await db
      .prepare("UPDATE users SET password=?,must_change=0 WHERE id=?")
      .run(hashPassword(v.password), u.id);
    await db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
    const user = publicUser(
      await db.prepare("SELECT * FROM users WHERE id=?").get(u.id),
    );
    await audit(req, "password-change", u.id);
    res.json({
      user,
      csrf: await beginSession(res, user),
    });
  });
  app.put("/api/admin/users/:id/permissions", requireUser, async (req, res) => {
    if (req.user.role !== "superadmin")
      return res.status(403).json({
        error: "只有最高管理员可以分配权限",
      });
    const v = z
      .object({
        permissions: z
          .array(z.enum(Object.keys(permissionDefinitions)))
          .max(Object.keys(permissionDefinitions).length),
      })
      .parse(req.body);
    const target = await db
      .prepare("SELECT * FROM users WHERE id=?")
      .get(req.params.id);
    if (!target)
      return res.status(404).json({
        error: "用户不存在",
      });
    if (target.role === "superadmin")
      return res.status(403).json({
        error: "最高管理员身份不能通过此入口修改",
      });
    const permissions = [...new Set(v.permissions)];
    await db
      .prepare("UPDATE users SET role=?,permissions=? WHERE id=?")
      .run(
        permissions.length ? "admin" : "user",
        JSON.stringify(permissions),
        target.id,
      );
    await db.prepare("DELETE FROM sessions WHERE user_id=?").run(target.id);
    await audit(req, "permissions", target.id);
    res.json({
      ok: true,
    });
  });
}
