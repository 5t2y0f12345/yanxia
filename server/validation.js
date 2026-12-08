import { z } from "zod";
export const usernameSchema = z
  .string()
  .trim()
  .regex(/^[\p{L}\p{N}_]{2,4}$/u, "用户名应为 2–4 个中文、字母、数字或下划线");
export const passwordSchema = z
  .string()
  .min(8, "密码至少 8 位")
  .max(128, "密码最多 128 位")
  .regex(/[a-z]/, "必须包含小写字母")
  .regex(/[A-Z]/, "必须包含大写字母")
  .regex(/[0-9]/, "必须包含数字");
