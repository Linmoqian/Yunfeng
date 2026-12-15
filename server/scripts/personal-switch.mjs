/* 同一任务中真实切换模型，核对下一次推理采用的项目偏好与实际答复。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { mkdtempSync, appendFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { start } from "./personal-server.mjs";

function provider(baseUrl, id) {
  assert.ok(id && baseUrl && new URL(baseUrl).hostname === "127.0.0.1");
  return {
    api: "openai-completions",
    baseUrl,
    apiKey: "local",
    models: [{ id, contextWindow: 8192, maxTokens: 256 }],
  };
}
const first = provider(process.env.YF_LIVE_URL, process.env.YF_LIVE_MODEL);
const second = provider(process.env.YF_ALT_URL, process.env.YF_ALT_MODEL);
assert.notEqual(first.models[0].id, second.models[0].id);
const root = mkdtempSync(join(resolve(process.env.YF_EVIDENCE), "switch-"));
console.log(root);
const server = await start(root, first, second);
try {
  const { api, cwd } = server;
  const rule = (label) => "每次回复的第一行仅写项目代号 " + label + "。";
  const { memory } = await api("memory", {
    kind: "preference",
    content: rule("PINE"),
    scope: "project",
    projectKey: cwd,
  });
  const { task } = await api("tasks", {
    cwd,
    allowedTools: [],
    model: { provider: "local", modelId: first.models[0].id },
  });
  const path = "tasks/" + task.id;
  const send = (body) => api(path + "/commands", body);
  async function check(expected, modelId, turn) {
    await send({ type: "prompt", message: "请按当前项目偏好只输出项目代号。" });
    for (let i = 0; i < 480; i++) {
      await sleep(250);
      const state = (await api(path)).task;
      if (state.status === "running") continue;
      const replies = (await api(path + "/conversation")).context.messages.filter((m) => m.role === "assistant");
      if (replies.length < turn) continue;
      const reply = replies.at(-1);
      const answer = reply.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("")
        .trim();
      const record = {
        task: state.id,
        session: state.sessionId,
        used: state.memoryUse,
        model: reply.model,
        usage: reply.usage,
        answer,
        expected,
      };
      appendFileSync(join(root, "attempts.jsonl"), JSON.stringify(record) + "\n");
      console.log(reply.model, answer);
      assert.equal(state.sessionId, task.sessionId);
      assert.deepEqual(
        state.memoryUse?.map((m) => m.id),
        [memory.id],
      );
      assert.equal(reply.model, modelId);
      assert.ok(reply.usage.output > 0);
      assert.equal(answer, expected);
      return;
    }
    throw Error("未收到模型答复");
  }
  await check("PINE", first.models[0].id, 1);
  await send({ type: "setModel", provider: "alternate", modelId: second.models[0].id });
  await check("PINE", second.models[0].id, 2);
  await api("memory/" + memory.id, { content: rule("OAK") }, "PATCH");
  await check("OAK", second.models[0].id, 3);
} finally {
  await server.stop();
}
