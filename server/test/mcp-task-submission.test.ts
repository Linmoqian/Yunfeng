// 验证 MCP 写路径使用真实任务存储与会话文件，保持待人工开始。
// Created on 2026-11-30
// @author: https://github.com/Linmoqian

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTaskGateway } from "../scripts/mcp-task-gateway.mjs";
import { mcpSubmissionGrant } from "../src/task/mcp-submission.js";

test("真实交办保存两种模式的完整目标及回执，重建 TaskStore 后仍只创建一次", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "yunfeng-submit-fixture-"));
  const agentDir = join(home, "agent");
  const project = join(home, "project");
  await mkdir(project);
  const root = await realpath(project);
  const dataDir = join(home, "data");
  process.env.YUNFENG_RUNTIME_HOME = home;
  process.env.YUNFENG_AGENT_DIR = agentDir;
  const { createTaskContextForDataDir } = await import("../src/task/task-context.js");
  const { handleMcpTaskSubmit } = await import("../src/task/task-routes.js");
  const { getRpcSession, getRunningRpcSessionIds } = await import("../src/rpc-manager.js");
  const { getResearchService } = await import("../src/research/service.js");
  const { resolveSessionPath } = await import("../src/session-reader.js");
  globalThis.__yfContext = createTaskContextForDataDir(dataDir);

  const token = "fixture_" + "q".repeat(32);
  const grant = mcpSubmissionGrant({
    YUNFENG_MCP_PROJECT_ID: "fixture-project", YUNFENG_MCP_PROJECT_ROOT: root,
    YUNFENG_MCP_SUBMIT_TOKEN_SHA256: createHash("sha256").update(token).digest("hex"),
  });
  const server = createServer((req, res) => {
    assert.equal(req.url, "/internal/mcp/task-submit");
    void handleMcpTaskSubmit(req, grant).then((reply) => {
      res.writeHead(reply.status, { "Content-Type": "application/json", ...reply.headers }).end(JSON.stringify(reply.body));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await getResearchService().close();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    await rm(home, { recursive: true, force: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EBUSY" && error.code !== "EPERM") throw error;
    });
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const gateway = await createTaskGateway({ projectId: "fixture-project", projectRoot: root, upstreamPort: address.port, submitToken: token });
  const goal = "使用测试数据验证已批准的任务说明。".repeat(6);
  const inputs = ["development", "research"].map((mode) => ({ projectId: "fixture-project", requestId: `prepare-${mode}`, mode, goal }));
  const [development, research] = await Promise.all(inputs.map((input) => gateway.call("task_submit", input)));
  const storedDevelopment = globalThis.__yfContext.store.get(development.taskId!);
  const storedResearch = globalThis.__yfContext.store.get(research.taskId!);
  assert.ok(storedDevelopment && storedResearch);
  assert.equal(storedDevelopment.mode, "development");
  assert.equal(storedDevelopment.status, "waiting_input");
  assert.equal(storedDevelopment.currentAction, "等待工程师确认并开始");
  assert.equal(getRpcSession(storedDevelopment.sessionId), undefined);
  const conversationFile = await resolveSessionPath(storedDevelopment.sessionId);
  assert.ok(conversationFile);
  const lines = (await readFile(conversationFile, "utf8")).trimEnd().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines.length, 2);
  assert.equal(lines[1].message.role, "user");
  assert.equal(lines[1].message.content, goal);
  assert.equal(storedResearch.mode, "research");
  assert.equal(storedResearch.status, "waiting_input");
  assert.equal(storedResearch.currentAction, "等待工程师确认并开始");
  assert.equal(storedResearch.autonomy?.phase, "PAUSED");
  assert.equal(storedResearch.autonomy?.goal, goal);
  assert.deepEqual(storedResearch.autonomy?.permissions, { commands: [], writeRoots: [] });
  assert.equal(storedResearch.autonomy?.jobId, undefined);
  assert.deepEqual(getRunningRpcSessionIds(), []);
  assert.equal(globalThis.__yfContext.store.listWakeIntents(research.taskId!).length, 0);

  globalThis.__yfContext = createTaskContextForDataDir(dataDir);
  const replay = await Promise.all(inputs.map((input) => gateway.call("task_submit", input)));
  assert.deepEqual(replay, [{ ...development, replayed: true }, { ...research, replayed: true }]);
  assert.equal(globalThis.__yfContext.store.findAll().length, 2);
});
