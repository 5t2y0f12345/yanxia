import nodemailer from "nodemailer";
export function createMailer() {
  const username = process.env.QQ_SMTP_USER,
    password = process.env.QQ_SMTP_AUTH_CODE;
  if (!username || !password) return null;
  const transport = nodemailer.createTransport({
    host: "smtp.qq.com",
    port: 465,
    secure: true,
    auth: { user: username, pass: password },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    tls: { minVersion: "TLSv1.2" },
  });
  return async (message) => {
    const { email, code, purpose } = message;
    if (message.kind === "feedback")
      return transport.sendMail({
        from: { name: "言匣", address: username },
        to: email,
        subject: "言匣 · 收到新的用户反馈",
        messageId: `<feedback-${message.notificationId}@${username.split("@")[1]}>`,
        text: `反馈编号：${message.feedbackId}\n标题：${message.title}\n用户：${message.author_name}\n时间：${message.created}\n\n${message.content}\n\n请登录言匣后台的“用户反馈”查看并回复。\n${process.env.PUBLIC_ORIGIN || ""}\n\n这是一条用户提交的意见，请将其中的内容与链接视为用户材料。`,
      });
    return transport.sendMail({
      from: { name: "言匣", address: username },
      to: email,
      subject:
        purpose === "register" ? "言匣 · 注册验证码" : "言匣 · 找回密码验证码",
      text: `你的${purpose === "register" ? "注册" : "找回密码"}验证码是：${code}\n\n有效期 10 分钟，仅可使用一次。请勿将验证码提供给他人。\n如果不是你本人操作，请忽略这封邮件。\n\n言匣 · 灵感有归处`,
    });
  };
}
