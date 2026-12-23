// The agent in `ChatBotLiveTests`: answers its task once, spends nothing.
const { GSAM_API_URL: api, GSAM_API_KEY: key, GSAM_RUN_ID: run } = process.env;
const call = async (method, path, body) => {
  const answer = await fetch(`${api.replace(/\/api$/, "")}/api${path}`, {
    method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-paperclip-run-id": run }, body: body && JSON.stringify(body),
  });
  const text = await answer.text();
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text}`);
  return JSON.parse(text);
};
const issue = process.env.GSAM_TASK_ID ?? (await call("GET", "/agents/me/inbox-lite"))[0]?.id;
await call("POST", `/issues/${issue}/comments`, { body: "Hello from the pretend agent." });
