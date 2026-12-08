import { z } from "zod";
const codes = [
  "minor_language",
  "off_topic",
  "spam",
  "explicit_abuse",
  "unusable",
  "uncertain",
  "source_uncertain",
  "major_rewrite",
  "prompt_injection",
  "metadata_issue",
];
export const resultSchema = z
  .object({
    judge: z.enum(["pass", "reject", "manual"]),
    fixed_content: z.string().max(20000),
    modify_note: z.string().max(1500),
    reason: z.string().max(1500),
    comment: z.string().max(1500),
    issue_codes: z.array(z.enum(codes)).max(8),
    evidence: z
      .array(
        z
          .object({
            field: z.enum([
              "content",
              "title",
              "summary",
              "basis",
              "example",
              "sourceNote",
            ]),
            excerpt: z.string().min(1).max(300),
            note: z.string().min(1).max(500),
          })
          .strict(),
      )
      .max(5),
    meaning_preserved: z.boolean(),
  })
  .strict();
export const manual = (comment) => ({
  judge: "manual",
  fixed_content: "",
  modify_note: "",
  reason: "",
  comment,
  issue_codes: ["uncertain"],
  evidence: [],
  meaning_preserved: false,
});
// Banded Unicode Levenshtein distance, bounded by a small edit budget.
export function withinEditBudget(original, revised) {
  const a = Array.from(original),
    b = Array.from(revised),
    limit = Math.min(30, Math.max(1, Math.floor(a.length * 0.05)));
  if (Math.abs(a.length - b.length) > limit) return false;
  let previous = new Map();
  for (let j = 0; j <= Math.min(b.length, limit); j++) previous.set(j, j);
  for (let i = 1; i <= a.length; i++) {
    const row = new Map();
    for (
      let j = Math.max(0, i - limit);
      j <= Math.min(b.length, i + limit);
      j++
    ) {
      const n =
        j === 0
          ? i
          : Math.min(
              (previous.get(j) ?? Infinity) + 1,
              (row.get(j - 1) ?? Infinity) + 1,
              (previous.get(j - 1) ?? Infinity) +
                (a[i - 1] === b[j - 1] ? 0 : 1),
            );
      row.set(j, n);
    }
    previous = row;
  }
  return (previous.get(b.length) ?? Infinity) <= limit;
}
const protectedParts = (text) => ({
  variables: text.match(/\{\{[^{}]*\}\}/g) || [],
  code: text.match(/```[\s\S]*?```|`[^`\n]+`/g) || [],
  numbers: text.match(/\d+(?:[.,:]\d+)*/g) || [],
  links: text.match(/https?:\/\/[^\s<>"）]+/g) || [],
  conditions:
    text.match(/禁止|不得|不能|不允许|不应|必须|可以|允许|不要|仅限|不/g) || [],
});
export function guardResult(raw, submission) {
  const parsed = resultSchema.safeParse(raw);
  if (!parsed.success) return manual("AI 返回格式不符合要求，转人工审核。");
  const r = parsed.data;
  if (
    r.evidence.some(
      (e) => !String(submission[e.field] || "").includes(e.excerpt),
    )
  )
    return manual("AI 提供的证据无法在原稿中定位，转人工核查。");
  if (r.judge === "pass") {
    if (
      !r.fixed_content.trim() ||
      !r.modify_note.trim() ||
      r.reason ||
      r.comment ||
      !r.meaning_preserved ||
      r.issue_codes.some((c) => c !== "minor_language")
    )
      return manual("AI 的通过结论与字段不一致，转人工审核。");
    if (
      JSON.stringify(protectedParts(submission.content)) !==
      JSON.stringify(protectedParts(r.fixed_content))
    )
      return manual(
        "修订改动了变量、代码、数字、链接或条件，已保留原稿并转人工。",
      );
    if (!withinEditBudget(submission.content, r.fixed_content))
      return manual("修订幅度超出轻微修改范围，已保留原稿并转人工。");
    if (
      submission.allowMinorEdits === false &&
      r.fixed_content !== submission.content
    )
      return manual("作者选择不接受自动修改，请人工核查建议修订。");
    if (
      r.fixed_content !== submission.content &&
      !r.issue_codes.includes("minor_language")
    )
      return manual("修订缺少修改类型说明，转人工审核。");
  } else if (r.judge === "reject") {
    if (
      r.fixed_content ||
      r.modify_note ||
      r.comment ||
      !r.reason.trim() ||
      r.meaning_preserved ||
      !r.evidence.length ||
      !r.issue_codes.length ||
      r.issue_codes.some(
        (c) => !["off_topic", "spam", "explicit_abuse", "unusable"].includes(c),
      )
    )
      return manual("驳回依据不足或涉及不确定问题，转人工审核。");
  } else if (
    r.fixed_content ||
    r.modify_note ||
    r.reason ||
    !r.comment.trim() ||
    r.meaning_preserved
  )
    return manual("AI 的人工分流结果格式不一致，转人工审核。");
  return r;
}
