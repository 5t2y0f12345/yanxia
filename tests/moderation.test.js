import { test } from "node:test";
import assert from "node:assert/strict";
import { guardResult, withinEditBudget } from "../server/moderation/guard.js";
const text =
  "请为校园读书活动撰斜一段清晰自然的预告，保留活动时间和地点，列出参与方式，并使用温和友善的语气。";
const submission = {
  title: "读书活动预告",
  content: text,
  allowMinorEdits: true,
};
const pass = (content = text.replace("撰斜", "撰写")) => ({
  judge: "pass",
  fixed_content: content,
  modify_note: content === text ? "无需修改" : "将“撰斜”改为“撰写”",
  reason: "",
  comment: "",
  issue_codes: content === text ? [] : ["minor_language"],
  evidence: [],
  meaning_preserved: true,
});
test("unchanged and genuinely small corrections pass structural guard", () => {
  assert.equal(guardResult(pass(text), submission).judge, "pass");
  assert.equal(guardResult(pass(), submission).judge, "pass");
});
test("variables, numeric facts, code and negation are immutable", () => {
  for (const [a, b] of [
    ["{{主题}}", "{{题目}}"],
    ["100", "101"],
    ["`run()`", "`runs()`"],
    ["不要", "可以"],
  ]) {
    const content = text + "。额外约束：" + a;
    assert.equal(
      guardResult(pass(content.replace(a, b)), { ...submission, content })
        .judge,
      "manual",
    );
  }
});
test("large rewrites, empty output and contradictory fields are manual", () => {
  assert.equal(
    guardResult(pass("请改写为完全不同的题材，并添加新人物。"), submission)
      .judge,
    "manual",
  );
  assert.equal(
    guardResult({ ...pass(), fixed_content: "" }, submission).judge,
    "manual",
  );
  assert.equal(
    guardResult({ ...pass(), reason: "存在严重问题" }, submission).judge,
    "manual",
  );
  assert.equal(guardResult({ judge: "pass" }, submission).judge, "manual");
});
test("authors can decline automatic changes", () => {
  assert.equal(
    guardResult(pass(), { ...submission, allowMinorEdits: false }).judge,
    "manual",
  );
  assert.equal(
    guardResult(pass(text), { ...submission, allowMinorEdits: false }).judge,
    "pass",
  );
});
test("a rejection requires an allowed issue and exact source evidence", () => {
  const reject = {
    judge: "reject",
    fixed_content: "",
    modify_note: "",
    reason: "正文只有广告，缺少可复用任务。请补充实际提示词。",
    comment: "",
    issue_codes: ["spam"],
    evidence: [
      { field: "content", excerpt: "加群购买", note: "正文只有购买广告" },
    ],
    meaning_preserved: false,
  };
  assert.equal(
    guardResult(reject, { content: "加群购买加群购买加群购买" }).judge,
    "reject",
  );
  assert.equal(
    guardResult(reject, { content: "请策划校园活动" }).judge,
    "manual",
  );
  assert.equal(
    guardResult(
      { ...reject, issue_codes: ["source_uncertain"] },
      { content: "加群购买" },
    ).judge,
    "manual",
  );
});
test("bounded edit distance handles insertions, deletions, Unicode and long text", () => {
  assert.ok(withinEditBudget("这是一个正常的句子。", "这是一个正常的句子！"));
  assert.ok(!withinEditBudget("请写校园活动预告", "请设计复杂智能体工作流程"));
  assert.ok(withinEditBudget("甲".repeat(10000), "甲".repeat(9999) + "乙"));
});
