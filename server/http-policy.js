export function createHttpPolicy({
  origins = [
    process.env.PUBLIC_ORIGIN,
    ...(process.env.ALLOWED_ORIGINS || "").split(","),
  ].filter(Boolean),
  sameSite = process.env.SESSION_COOKIE_SAMESITE || "lax",
  secure = process.env.NODE_ENV === "production",
} = {}) {
  if (!["lax", "strict", "none"].includes(sameSite))
    throw new Error("SESSION_COOKIE_SAMESITE 必须为 lax、strict 或 none");
  if (sameSite === "none" && !secure)
    throw new Error("跨站 Cookie 必须使用 HTTPS 生产环境");
  const allowed = new Set(
    origins.map((value) => {
      const u = new URL(value.trim());
      if (
        !["http:", "https:"].includes(u.protocol) ||
        u.username ||
        u.password ||
        u.pathname !== "/" ||
        u.search ||
        u.hash
      )
        throw new Error("允许来源必须是完整站点 origin，不含路径");
      return u.origin;
    }),
  );
  return {
    cookie: { httpOnly: true, secure, sameSite, path: "/" },
    middleware(req, res, next) {
      const origin = req.headers.origin;
      res.vary("Origin");
      if (origin) {
        let parsed;
        try {
          parsed = new URL(origin);
        } catch {
          return res.status(403).json({ error: "不允许的请求来源" });
        }
        const valid =
          parsed.origin === origin &&
          ["http:", "https:"].includes(parsed.protocol);
        const accepted =
          valid &&
          (allowed.has(origin) ||
            (!allowed.size && parsed.host === req.get("host")));
        if (!accepted)
          return res.status(403).json({ error: "不允许的请求来源" });
        res.set({
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Credentials": "true",
        });
      }
      if (req.method === "OPTIONS") {
        if (!origin) return res.sendStatus(400);
        const method = req.headers["access-control-request-method"];
        const headers = (req.headers["access-control-request-headers"] || "")
          .toLowerCase()
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);
        if (
          !["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method) ||
          headers.some(
            (x) =>
              !["content-type", "x-requested-with", "x-csrf-token"].includes(x),
          )
        )
          return res.sendStatus(403);
        res.set({
          "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE",
          "Access-Control-Allow-Headers":
            "Content-Type, X-Requested-With, X-CSRF-Token",
          "Access-Control-Max-Age": "600",
        });
        return res.sendStatus(204);
      }
      next();
    },
  };
}
