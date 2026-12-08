import { randomUUID } from "node:crypto";
import { guardResult, manual } from "./guard.js";
import { POLICY_VERSION } from "./policy.js";
const stamp = () => new Date().toISOString();
export function createModerationService(db, provider) {
  let timer = null,
    working = null,
    stopped = false;
  const settings = async () => {
    const row = await db
      .prepare("SELECT value FROM metadata WHERE meta_key='ai_review_mode'")
      .get();
    return {
      mode: row?.value || process.env.AI_REVIEW_MODE || "auto",
      configured: !!provider,
      model: provider?.model || process.env.DEEPSEEK_MODEL || "deepseek-flash",
      policyVersion: POLICY_VERSION,
    };
  };
  async function enqueue(p) {
    const config = await settings();
    const id = randomUUID(),
      enabled = provider && config.mode !== "off";
    await db
      .prepare(
        "INSERT INTO moderation_jobs(id,prompt_id,version,snapshot,status,outcome,note,model,policy_version,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        id,
        p.id,
        p.version,
        p.data,
        enabled ? "queued" : "done",
        enabled ? null : "manual",
        enabled ? "等待 AI 初审" : "已进入人工审核队列",
        config.model,
        POLICY_VERSION,
        stamp(),
        stamp(),
      );
    return id;
  }
  async function version(p, actor) {
    await db
      .prepare(
        "INSERT INTO revisions(prompt_id,data,status,version,actor,created) VALUES (?,?,?,?,?,?)",
      )
      .run(p.id, p.data, p.status, p.version, actor, stamp());
  }
  async function finish(job, result, token) {
    await db.transaction(async () => {
      const current = await db
        .prepare("SELECT * FROM moderation_jobs WHERE id=? FOR UPDATE")
        .get(job.id);
      if (
        !current ||
        current.status !== "running" ||
        current.lease_token !== token
      )
        return;
      const p = await db
        .prepare("SELECT * FROM prompts WHERE id=?")
        .get(job.prompt_id);
      if (!p || p.status !== "pending" || p.version !== job.version) {
        await db
          .prepare(
            "UPDATE moderation_jobs SET status='done',outcome='stale',note=?,result=?,updated=? WHERE id=?",
          )
          .run(
            "稿件已修改或已由人工处理，未应用旧审核结果",
            JSON.stringify(result),
            stamp(),
            job.id,
          );
        return;
      }
      const config = await settings();
      let outcome = result.judge;
      if (config.mode !== "auto") outcome = "manual";
      const note =
        outcome === "pass"
          ? "AI 初审通过：" + result.modify_note
          : outcome === "reject"
            ? "AI 初审退回：" + result.reason
            : config.mode === "assist"
              ? "AI 已给出建议，等待人工审核。" +
                (result.comment || result.reason || result.modify_note)
              : result.comment || "已转人工审核";
      if (outcome === "pass") {
        const data = JSON.parse(job.snapshot),
          publishedData = {
            ...data,
            content: result.fixed_content,
            sourceId: p.id,
          };
        const published = await db
          .prepare("SELECT * FROM prompts WHERE source_id=? FOR UPDATE")
          .get(p.id);
        if (published) {
          await version(published, "ai:deepseek");
          await db
            .prepare(
              "UPDATE prompts SET data=?,status='published',version=version+1,updated=? WHERE id=?",
            )
            .run(JSON.stringify(publishedData), stamp(), published.id);
        } else
          await db
            .prepare(
              "INSERT INTO prompts(id,data,status,review_note,created,updated) VALUES (?,?,'published','',?,?)",
            )
            .run(randomUUID(), JSON.stringify(publishedData), stamp(), stamp());
      }
      if (outcome !== "manual") await version(p, "ai:deepseek");
      await db
        .prepare(
          "UPDATE prompts SET status=?,review_note=?,version=version+?,updated=? WHERE id=?",
        )
        .run(
          outcome === "pass"
            ? "approved"
            : outcome === "reject"
              ? "rejected"
              : "pending",
          note,
          outcome === "manual" ? 0 : 1,
          stamp(),
          p.id,
        );
      await db
        .prepare(
          "UPDATE moderation_jobs SET status='done',outcome=?,result=?,note=?,updated=? WHERE id=?",
        )
        .run(outcome, JSON.stringify(result), note, stamp(), job.id);
      await db
        .prepare(
          "INSERT INTO audit(actor,action,target,created) VALUES (?,?,?,?)",
        )
        .run("ai:deepseek", "ai-" + outcome, p.id, stamp());
    });
  }
  async function runOnce() {
    if (stopped) return false;
    const token = randomUUID();
    const job = await db.transaction(async () => {
      const p = await db
        .prepare(
          "SELECT * FROM moderation_jobs WHERE status='queued' OR (status='running' AND lease_until<?) ORDER BY created LIMIT 1 FOR UPDATE SKIP LOCKED",
        )
        .get(Date.now());
      if (!p) return null;
      await db
        .prepare(
          "UPDATE moderation_jobs SET status='running',attempts=attempts+1,lease_until=?,lease_token=?,updated=? WHERE id=?",
        )
        .run(Date.now() + 120000, token, stamp(), p.id);
      return p;
    });
    if (!job) return false;
    let result;
    try {
      const config = await settings(),
        snapshot = JSON.parse(job.snapshot);
      const daily = (
        await db
          .prepare(
            "SELECT COUNT(*) as count FROM moderation_jobs WHERE attempts>0 AND created>=?",
          )
          .get(new Date(Date.now() - 86400000).toISOString())
      ).count;
      if (!provider || config.mode === "off")
        result = manual("AI 初审未启用，转人工审核。");
      else if (job.attempts >= 2)
        result = manual("自动审核多次中断，转人工审核。");
      else if (daily > Number(process.env.AI_REVIEW_DAILY_LIMIT || 200))
        result = manual("已进入人工审核队列。");
      else if (JSON.stringify(snapshot).length > 16000)
        result = manual("稿件较长，转人工审核以保留上下文。");
      else {
        result = guardResult(await provider.review(snapshot), snapshot);
        if (
          result.judge === "pass" &&
          result.fixed_content !== snapshot.content
        ) {
          const checked = await provider.verify(
            snapshot.content,
            result.fixed_content,
          );
          if (!checked?.equivalent || !checked?.minor_only)
            result = manual("自动修订未通过原意复核，已保留原稿并转人工。");
        }
      }
    } catch (error) {
      console.error("AI review fallback:", error.name || "provider-error");
      result = manual("自动审核暂未完成，已转人工处理，无需重复投稿。");
    }
    await finish(job, result, token);
    return true;
  }
  return {
    settings,
    enqueue,
    runOnce,
    start() {
      if (timer) return;
      stopped = false;
      const tick = () => {
        if (!working)
          working = runOnce()
            .catch((e) =>
              console.error("Moderation worker error:", e.code || e.name),
            )
            .finally(() => (working = null));
      };
      timer = setInterval(tick, 1500);
      timer.unref();
      tick();
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      timer = null;
      if (working) await working;
    },
  };
}
