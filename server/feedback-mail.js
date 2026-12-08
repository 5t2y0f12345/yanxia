import { randomUUID } from "node:crypto";
import { FEEDBACK_RECIPIENT } from "./feedback.js";
export function createFeedbackMailWorker(db, mailer) {
  let timer = null,
    working = null,
    stopped = false;
  async function runOnce() {
    if (!mailer || stopped) return false;
    const token = randomUUID(),
      job = await db.transaction(async () => {
        const row = await db
          .prepare(
            "SELECT * FROM feedback_notifications WHERE (status='queued' AND next_attempt<=?) OR (status='sending' AND lease_until<?) ORDER BY created LIMIT 1 FOR UPDATE SKIP LOCKED",
          )
          .get(Date.now(), Date.now());
        if (!row) return null;
        await db
          .prepare(
            "UPDATE feedback_notifications SET status='sending',attempts=attempts+1,lease_until=?,lease_token=? WHERE id=?",
          )
          .run(Date.now() + 90000, token, row.id);
        return row;
      });
    if (!job) return false;
    try {
      if (job.attempts >= 5) throw Error("attempt-limit");
      const row = await db
        .prepare(
          "SELECT f.title,m.content,m.author_name,m.created FROM feedback f JOIN feedback_messages m ON m.feedback_id=f.id WHERE f.id=? AND m.id=?",
        )
        .get(job.feedback_id, job.message_id);
      await mailer({
        kind: "feedback",
        email: FEEDBACK_RECIPIENT,
        feedbackId: job.feedback_id,
        notificationId: job.id,
        ...row,
      });
      await db
        .prepare(
          "UPDATE feedback_notifications SET status='sent',error_note='',sent_at=? WHERE id=? AND lease_token=? AND status='sending'",
        )
        .run(new Date().toISOString(), job.id, token);
    } catch {
      await db
        .prepare(
          "UPDATE feedback_notifications SET status=?,next_attempt=?,error_note=? WHERE id=? AND lease_token=? AND status='sending'",
        )
        .run(
          job.attempts + 1 >= 5 ? "failed" : "queued",
          Date.now() + Math.min(3600000, 60000 * 2 ** job.attempts),
          "邮件未成功提交至发件服务器，请检查 SMTP 配置后重试",
          job.id,
          token,
        );
    }
    await db
      .prepare(
        "INSERT INTO feedback_events(feedback_id,user_id,created) SELECT id,user_id,? FROM feedback WHERE id=?",
      )
      .run(new Date().toISOString(), job.feedback_id);
    return true;
  }
  return {
    runOnce,
    start() {
      if (timer) return;
      stopped = false;
      const tick = () => {
        if (!working)
          working = runOnce()
            .catch((e) =>
              console.error("Feedback mail worker:", e.code || e.name),
            )
            .finally(() => (working = null));
      };
      timer = setInterval(tick, 2000);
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
