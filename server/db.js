import mysql from "mysql2/promise";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFile } from "node:fs/promises";
import { categories, seedPrompts } from "./seed.js";

export async function openDatabase({
  database = process.env.MYSQL_DATABASE || "yanxia",
  seed = true,
} = {}) {
  const pool = mysql.createPool({
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT) || 3306,
    user: process.env.MYSQL_USER || "yanxia",
    password: process.env.MYSQL_PASSWORD || "",
    database,
    connectionLimit: 10,
    waitForConnections: true,
    queueLimit: 50,
    charset: "utf8mb4_unicode_ci",
    jsonStrings: true,
    decimalNumbers: true,
    connectTimeout: 10000,
    ...(process.env.MYSQL_SSL === "true"
      ? { ssl: { rejectUnauthorized: true } }
      : {}),
  });
  const context = new AsyncLocalStorage();
  const query = async (sql, params = []) => {
    const conn = context.getStore() || pool;
    const [rows] = await conn.execute(sql, params);
    return rows;
  };
  const db = {
    pool,
    query,
    prepare(sql) {
      const locked = () =>
        context.getStore() &&
        /^SELECT \* FROM (prompts|users|email_codes)\b/i.test(sql) &&
        !sql.includes("FOR UPDATE")
          ? sql + " FOR UPDATE"
          : sql;
      return {
        get: async (...args) => (await query(locked(), args))[0],
        all: (...args) => query(sql, args),
        run: (...args) => query(sql, args),
      };
    },
    async transaction(fn) {
      if (context.getStore()) return fn();
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const value = await context.run(conn, fn);
        await conn.commit();
        return value;
      } catch (e) {
        await conn.rollback();
        throw e;
      } finally {
        conn.release();
      }
    },
    close: () => pool.end(),
  };
  try {
    const schema = await readFile(
      new URL("../database/001-init.sql", import.meta.url),
      "utf8",
    );
    for (const sql of schema
      .split(";")
      .map((x) => x.trim())
      .filter(Boolean))
      await pool.query(sql);
    if (seed)
      await db.transaction(async () => {
        await query(
          "INSERT INTO metadata(meta_key,value) VALUES ('seed_lock','1') ON DUPLICATE KEY UPDATE value=VALUES(value)",
        );
        if (
          !(await db
            .prepare("SELECT 1 FROM metadata WHERE meta_key='seeded'")
            .get())
        ) {
          for (const [i, c] of categories.entries())
            await db
              .prepare("INSERT INTO categories VALUES (?,?,?,?,?)")
              .run(c[0], c[1], c[2], c[3], i);
          for (const p of seedPrompts)
            await db
              .prepare(
                "INSERT INTO prompts(id,data,status,review_note,created,updated) VALUES (?,?,'published','',?,?)",
              )
              .run(
                p.id,
                JSON.stringify(p),
                new Date().toISOString(),
                new Date().toISOString(),
              );
          await db
            .prepare(
              "INSERT INTO metadata(meta_key,value) VALUES ('seeded','1')",
            )
            .run();
        }
      });
  } catch (e) {
    await pool.end();
    throw e;
  }
  return db;
}

// Commit before sending a mutation response. Error responses still commit intentional
// validation counters (for example wrong OTP attempts); thrown errors roll back.
export function transactionalRoutes(app, db) {
  for (const method of ["post", "put", "patch", "delete"]) {
    const original = app[method].bind(app);
    app[method] = (path, ...handlers) => {
      const handler = handlers.pop();
      return original(path, ...handlers, async (req, res, next) => {
        const send = res.json.bind(res);
        let result,
          hasResult = false;
        res.json = (body) => {
          result = body;
          hasResult = true;
          return res;
        };
        try {
          await db.transaction(() => handler(req, res));
          res.json = send;
          if (hasResult) send(result);
        } catch (error) {
          res.json = send;
          next(error);
        }
      });
    };
  }
}
