import { z } from "zod";
import { REVIEW_SYSTEM_PROMPT, VERIFY_SYSTEM_PROMPT } from "./policy.js";
export function createDeepseekProvider() {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) return null;
  const model = process.env.DEEPSEEK_MODEL || "deepseek-flash";
  async function call(system, input, maxTokens) {
    const res = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: JSON.stringify(input) },
        ],
        response_format: { type: "json_object" },
        thinking: { type: "disabled" },
        max_tokens: maxTokens,
        stream: false,
      }),
    });
    if (!res.ok) throw new Error("DeepSeek 请求失败，状态 " + res.status);
    const body = await res.json(),
      choice = body.choices?.[0];
    if (choice?.finish_reason !== "stop" || !choice.message?.content?.trim())
      throw new Error("DeepSeek 返回为空或不完整");
    return JSON.parse(choice.message.content);
  }
  return {
    model,
    review: (submission) => call(REVIEW_SYSTEM_PROMPT, { submission }, 14000),
    async verify(original, revised) {
      const value = await call(
        VERIFY_SYSTEM_PROMPT,
        { original, revised },
        700,
      );
      return z
        .object({
          equivalent: z.boolean(),
          minor_only: z.boolean(),
          note: z.string().max(1000),
        })
        .strict()
        .parse(value);
    },
  };
}
