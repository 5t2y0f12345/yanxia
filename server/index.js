import { createApp } from "./app.js";
const args = process.argv.slice(2);
const port =
  Number(args[args.indexOf("--port") + 1]) || Number(process.env.PORT) || 3001;
const host = args.includes("--host")
  ? args[args.indexOf("--host") + 1]
  : "0.0.0.0";
const app = await createApp();
app.locals.moderation.start();
app.locals.feedbackMail.start();
const server = app.listen(port, host, () =>
  console.log(`言匣 API ready on port ${port}`),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    app.locals.feedback.closeStreams();
    server.close(async () => {
      await app.locals.moderation.stop();
      await app.locals.feedbackMail.stop();
      await app.locals.db.close();
      process.exit(0);
    });
  });
