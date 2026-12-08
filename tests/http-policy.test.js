import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createHttpPolicy } from "../server/http-policy.js";

test("credentialed cross-origin API requires exact origin and permits only expected preflight headers", async () => {
  const app = express(),
    policy = createHttpPolicy({
      origins: ["https://prompts.example.com"],
      sameSite: "lax",
      secure: true,
    });
  app.use(policy.middleware);
  app.get("/api/session", (req, res) => res.json({ ok: true }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const url = `http://127.0.0.1:${server.address().port}/api/session`;
  try {
    let r = await fetch(url, {
      headers: { Origin: "https://prompts.example.com" },
    });
    assert.equal(r.status, 200);
    assert.equal(
      r.headers.get("access-control-allow-origin"),
      "https://prompts.example.com",
    );
    assert.equal(r.headers.get("access-control-allow-credentials"), "true");
    for (const origin of [
      "https://prompts.example.com.evil.test",
      "null",
      "not a URL",
    ]) {
      r = await fetch(url, { headers: { Origin: origin } });
      assert.equal(r.status, 403);
      assert.equal(r.headers.get("access-control-allow-origin"), null);
    }
    r = await fetch(url, {
      method: "OPTIONS",
      headers: {
        Origin: "https://prompts.example.com",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers":
          "content-type,x-csrf-token,x-requested-with",
      },
    });
    assert.equal(r.status, 204);
    r = await fetch(url, {
      method: "OPTIONS",
      headers: {
        Origin: "https://prompts.example.com",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "x-unexpected-header",
      },
    });
    assert.equal(r.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
test("cross-site cookies require secure transport and origins cannot include repository paths or credentials", () => {
  assert.throws(() =>
    createHttpPolicy({ origins: [], sameSite: "none", secure: false }),
  );
  assert.throws(() =>
    createHttpPolicy({ origins: ["https://name.github.io/repo/"] }),
  );
  assert.throws(() =>
    createHttpPolicy({ origins: ["https://name:password@example.com"] }),
  );
  const p = createHttpPolicy({ origins: [], sameSite: "none", secure: true });
  assert.deepEqual(p.cookie, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
  });
});
