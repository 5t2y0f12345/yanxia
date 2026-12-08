import { randomUUID, randomBytes } from "node:crypto";
import { writeFile, mkdir, readFile } from "node:fs/promises";
import { openDatabase } from "./db.js";
import { hashPassword } from "./auth.js";
import { usernameSchema, passwordSchema } from "./validation.js";
const email = (process.env.ADMIN_EMAIL || "3508044910@qq.com")
  .trim()
  .toLowerCase();
const name = usernameSchema.parse(process.env.ADMIN_NAME || "向南");
if (!/^\S+@\S+\.\S+$/.test(email))
  throw new Error("ADMIN_EMAIL 必须是有效的邮箱");
const password = passwordSchema.parse(
  process.env.ADMIN_PASSWORD ||
    (process.env.ADMIN_PASSWORD_FILE
      ? (await readFile(process.env.ADMIN_PASSWORD_FILE, "utf8")).trim()
      : null) ||
    "Yx8" + randomBytes(10).toString("base64url"),
);
const db = await openDatabase();
try {
  await db.transaction(async () => {
    if (
      await db
        .prepare(
          "SELECT 1 FROM users WHERE role='superadmin' OR email=? OR name=?",
        )
        .get(email, name)
    )
      throw new Error("最高管理员、邮箱或用户名已存在，初始化不会覆盖账号");
    await db
      .prepare(
        "INSERT INTO users(id,email,name,password,role,permissions,created,must_change) VALUES (?,?,?,?,'superadmin','[]',?,1)",
      )
      .run(
        randomUUID(),
        email,
        name,
        hashPassword(password),
        new Date().toISOString(),
      );
    await mkdir("private", { recursive: true });
    await writeFile(
      "private/initial-admin.txt",
      `言匣最高管理员初始化凭据\n用户名：${name}\n绑定邮箱：${email}\n初始密码：${password}\n\n首次登录必须修改密码。请妥善保管并在修改后删除此文件。\n此文件不应放入公开仓库、网页目录或源码分发包。\n`,
      { mode: 0o600, flag: "wx" },
    );
  });
  console.log(
    "最高管理员已创建，初始凭据保存在 private/initial-admin.txt；首次登录必须改密。",
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await db.close();
}
