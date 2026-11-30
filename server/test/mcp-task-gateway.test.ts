// 核对 MCP 生命周期、固定项目范围和只读有界事件。
// Created on 2026-11-30
// @author: https://github.com/Linmoqian

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createMcpSession, createTaskGateway } from "../scripts/mcp-task-gateway.mjs";
import { handleMcpSubmission, mcpSubmissionGrant } from "../src/task/mcp-submission.ts";

const timestamp = "2026-11-30T01:02:03.000Z";
const sensitive = "PRIVATE_PATH_OR_PROMPT";
const fixtureToken = "fixture_" + "z".repeat(32);
const initialize = {
  jsonrpc: "2.0", id: 1, method: "initialize",
  params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } },
};
const initialized = { jsonrpc: "2.0", method: "notifications/initialized" };
const rpc = (id: number, method: string, params?: unknown) => ({ jsonrpc: "2.0", id, method, params });
const tool = (name: string, argumentsObject: unknown) => rpc(2, "tools/call", { name, arguments: argumentsObject });

async function fixture(t: TestContext, submit = false) {
  const temporary = await mkdtemp(join(tmpdir(), "yunfeng-mcp-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const project = join(temporary, "team-project");
  await mkdir(join(project, "submodule"), { recursive: true });
  const cwd = await realpath(project);
  const task = {
    id: "task-1", cwd, status: "running", phase: "planning", updatedAt: timestamp, lastEventSeq: 2,
    pendingApprovalIds: [], title: sensitive, sessionId: sensitive, currentAction: sensitive,
  };
  const requests: string[] = [];
  const eventFrames: Record<string, unknown>[] = [];
  const options = { hangingSnapshot: false, oversizedStream: false, failPrepare: false };
  const grant = submit ? mcpSubmissionGrant({
    YUNFENG_MCP_PROJECT_ID: "approved-project", YUNFENG_MCP_PROJECT_ROOT: cwd,
    YUNFENG_MCP_SUBMIT_TOKEN_SHA256: createHash("sha256").update(fixtureToken).digest("hex"),
  }) : undefined;
  const actions: string[] = [];
  const receipts = new Map<string, { fingerprint: string; taskId?: string }>();
  const ports = {
    store: () => ({
      reserveSubmission(scope: string, requestId: string, fingerprint: string) {
        assert.equal(scope, grant?.scope);
        const existing = receipts.get(requestId);
        if (existing) {
          if (existing.fingerprint !== fingerprint) return { status: "conflict" } as const;
          if (existing.taskId) return { status: "committed", taskId: existing.taskId } as const;
          return { status: "pending" } as const;
        }
        receipts.set(requestId, { fingerprint });
        actions.push(`reserve:${requestId}`);
        return { status: "reserved" } as const;
      },
      completeSubmission(scope: string, requestId: string, taskId: string) {
        assert.equal(scope, grant?.scope);
        receipts.get(requestId)!.taskId = taskId;
        actions.push(`complete:${requestId}`);
      },
    }),
    prepare: async (root: string, goal: string, mode: string) => {
      assert.equal(root, cwd);
      actions.push(`prepare:${mode}:${goal}`);
      if (options.failPrepare) throw new Error(sensitive);
      return task.id;
    },
  };
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    if (request.url === "/internal/mcp/task-submit") {
      void handleMcpSubmission(request, grant, ports).then((value) => {
        response.writeHead(value.status, { "content-type": "application/json", ...value.headers }).end(JSON.stringify(value.body));
      });
      return;
    }
    if (request.url === "/api/tasks/task-1") {
      if (options.hangingSnapshot) return;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ task }));
      return;
    }
    if (request.url?.startsWith("/api/tasks/task-1/events?afterSeq=")) {
      response.setHeader("content-type", "text/event-stream");
      if (options.oversizedStream) {
        response.end("x".repeat(257 * 1024));
        return;
      }
      for (const data of eventFrames) response.write(`id: ${data.seq}\ndata: ${JSON.stringify(data)}\n\n`);
      response.end();
      return;
    }
    response.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  }));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing test address");
  const upstreamPort = address.port;
  const gateway = await createTaskGateway({
    projectId: "approved-project", projectRoot: cwd, upstreamPort,
    ...(submit ? { submitToken: fixtureToken } : {}),
  });
  return { gateway, cwd, upstreamPort, requests, task, eventFrames, options, actions, grant };
}

async function openMcp(gateway: Awaited<ReturnType<typeof createTaskGateway>>) {
  const receive = createMcpSession(gateway);
  await receive(initialize);
  await receive(initialized);
  return receive;
}

test("stdio 仅发 JSON-RPC，并在握手后公布两个只读工具", async (t) => {
  const { cwd, upstreamPort, requests } = await fixture(t);
  const entry = fileURLToPath(new URL("../scripts/mcp-task-gateway.mjs", import.meta.url));
  const child = spawn(process.execPath, [entry], {
    env: {
      ...process.env, YUNFENG_MCP_PROJECT_ID: "approved-project",
      YUNFENG_MCP_PROJECT_ROOT: cwd, YUNFENG_MCP_TASK_PORT: String(upstreamPort),
    },
  });
  t.after(() => child.kill());
  const stdout: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
  const exited = once(child, "close");
  child.stdin.end([
    "[invalid", "x".repeat(16 * 1024 + 1),
    JSON.stringify(rpc(10, "tools/list")), JSON.stringify(initialize),
    JSON.stringify(initialized), JSON.stringify(rpc(11, "tools/list")), "",
  ].join("\n"));
  assert.deepEqual(await exited, [0, null]);
  const lines = Buffer.concat(stdout).toString("utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => line.id), [null, null, 10, 1, 11]);
  assert.equal(lines[0].error.code, -32700);
  assert.equal(lines[1].error.code, -32700);
  assert.equal(lines[2].error.code, -32002);
  assert.equal(lines[3].result.protocolVersion, "2025-11-25");
  assert.deepEqual(lines[4].result.tools.map((item: { name: string }) => item.name), ["task_read", "task_events"]);
  assert.ok(lines[4].result.tools.every((item: { annotations: { readOnlyHint: boolean } }) => item.annotations.readOnlyHint));
  assert.deepEqual(requests, []);
});

test("任务快照保留空值，不回透项目路径、会话、正文或标题", async (t) => {
  const { gateway, cwd, requests } = await fixture(t);
  const receive = await openMcp(gateway);
  const reply = await receive(tool("task_read", { taskId: "task-1" }));
  assert.ok(reply && "result" in reply);
  const serialized = JSON.stringify(reply.result);
  assert.ok(!serialized.includes(sensitive));
  assert.ok(!serialized.includes(cwd));
  const value = JSON.parse(reply.result.content[0].text);
  assert.deepEqual(value.task, {
    projectId: "approved-project", taskId: "task-1", mode: null, status: "running", phase: "planning",
    researchPhase: null, pendingApprovalCount: 0, updatedAt: timestamp, completedAt: null, archivedAt: null,
  });
  assert.match(value.cursor, /^2\./);
  assert.deepEqual(requests, ["GET /api/tasks/task-1"]);
});

test("按游标限量补发状态事件，过滤审批正文和消息", async (t) => {
  const { gateway, task, requests, eventFrames } = await fixture(t);
  const initial = await gateway.call("task_read", { taskId: task.id });
  task.lastEventSeq = 5;
  const event = (seq: number, type: string, data: unknown) =>
    ({ taskId: task.id, seq, type, data, occurredAt: timestamp, id: sensitive });
  eventFrames.push(
    event(2, "task_updated", { kind: "connected" }),
    event(3, "message_delta", { message: sensitive }),
    event(4, "approval_requested", { title: sensitive, command: sensitive }),
    event(5, "task_updated", { status: "waiting_input", cwd: sensitive }),
  );
  const first = await gateway.call("task_events", { taskId: task.id, cursor: initial.cursor, limit: 1 });
  assert.deepEqual(first.events, [{ id: "task-1:4", sequence: 4, kind: "approval_requested", occurredAt: timestamp, status: null }]);
  assert.equal(first.hasMore, true);
  const next = await gateway.call("task_events", { taskId: task.id, cursor: first.cursor });
  assert.deepEqual(next.events, [{ id: "task-1:5", sequence: 5, kind: "task_updated", occurredAt: timestamp, status: "waiting_input" }]);
  assert.equal(next.hasMore, false);
  assert.ok(!JSON.stringify([first, next]).includes(sensitive));
  const last = await gateway.call("task_events", { taskId: task.id, cursor: next.cursor });
  assert.deepEqual(last.events, []);
  assert.deepEqual(requests, [
    "GET /api/tasks/task-1", "GET /api/tasks/task-1", "GET /api/tasks/task-1/events?afterSeq=2",
    "GET /api/tasks/task-1", "GET /api/tasks/task-1/events?afterSeq=4", "GET /api/tasks/task-1",
  ]);
});

test("拒绝未知任务、跨项目访问、伪造游标和注入参数", async (t) => {
  const { gateway, cwd, task, requests } = await fixture(t);
  const initial = await gateway.call("task_read", { taskId: task.id });
  await assert.rejects(gateway.call("task_read", { taskId: "../etc" }), { code: "INVALID_INPUT" });
  await assert.rejects(gateway.call("task_read", { taskId: task.id, cwd }), { code: "INVALID_INPUT" });
  await assert.rejects(gateway.call("task_events", { taskId: "task-2", cursor: initial.cursor }), { code: "RESYNC_REQUIRED" });
  await assert.rejects(gateway.call("task_events", { taskId: task.id, cursor: initial.cursor.replace(/^2/, "1") }), { code: "RESYNC_REQUIRED" });
  await assert.rejects(gateway.call("task_events", { taskId: task.id, cursor: initial.cursor, limit: 51 }), { code: "INVALID_INPUT" });
  await assert.rejects(gateway.call("task_read", { taskId: "task-2" }), { code: "ACCESS_DENIED" });
  task.cwd = `${join(cwd, "submodule")}${sep}..`;
  await assert.rejects(gateway.call("task_read", { taskId: task.id }), { code: "ACCESS_DENIED" });
  task.cwd = join(cwd, "submodule");
  task.lastEventSeq = 3;
  await assert.rejects(gateway.call("task_read", { taskId: task.id }), { code: "ACCESS_DENIED" });
  await assert.rejects(gateway.call("task_events", { taskId: task.id, cursor: initial.cursor }), { code: "ACCESS_DENIED" });
  assert.deepEqual(requests, [
    "GET /api/tasks/task-1", "GET /api/tasks/task-2", "GET /api/tasks/task-1",
    "GET /api/tasks/task-1", "GET /api/tasks/task-1",
  ]);
});

test("响应超限、事件串错任务和上游停顿只返回受控错误", async (t) => {
  const { gateway, task, eventFrames, options } = await fixture(t);
  const initial = await gateway.call("task_read", { taskId: task.id });
  const receive = await openMcp(gateway);
  async function errorCode(name: string, argumentsObject: unknown) {
    const reply = await receive(tool(name, argumentsObject));
    assert.ok(reply && "result" in reply);
    assert.equal(reply.result.isError, true);
    assert.ok(!JSON.stringify(reply.result).includes(sensitive));
    return JSON.parse(reply.result.content[0].text).code;
  }
  task.title = sensitive.repeat(22_000);
  assert.equal(await errorCode("task_read", { taskId: task.id }), "RETRY_LATER");
  task.title = sensitive;
  task.lastEventSeq = 3;
  const eventArguments = { taskId: task.id, cursor: initial.cursor };
  eventFrames.push({ taskId: "someone-else", seq: 3, type: "task_updated", data: sensitive });
  assert.equal(await errorCode("task_events", eventArguments), "RESYNC_REQUIRED");
  options.oversizedStream = true;
  assert.equal(await errorCode("task_events", eventArguments), "RESYNC_REQUIRED");
  options.hangingSnapshot = true;
  assert.equal(await errorCode("task_read", { taskId: task.id }), "RETRY_LATER");
});

test("只在宿主启用后公布交办，先预留，再建待确认任务并复用回执", async (t) => {
  const { gateway, requests, actions } = await fixture(t, true);
  const receive = await openMcp(gateway);
  const listed = await receive(rpc(3, "tools/list"));
  assert.ok(listed && "result" in listed);
  assert.ok(JSON.stringify(listed.result).includes("task_submit"));
  assert.ok(!JSON.stringify(listed.result).includes(fixtureToken));
  const input = { projectId: "approved-project", requestId: "submit-1", goal: "写验收报告", mode: "development" };
  const first = await gateway.call("task_submit", input);
  assert.deepEqual(first, {
    projectId: input.projectId, requestId: input.requestId, taskId: "task-1", mode: input.mode, state: "accepted", replayed: false,
  });
  const repeat = await gateway.call("task_submit", { ...input, goal: `  ${input.goal}\n` });
  assert.deepEqual(repeat, { ...first, replayed: true });
  await assert.rejects(gateway.call("task_submit", { ...input, mode: "research" }), { code: "REQUEST_CONFLICT" });
  await assert.rejects(gateway.call("task_submit", { ...input, permissions: { devices: true } }), { code: "INVALID_INPUT" });
  await assert.rejects(gateway.call("task_submit", { ...input, projectId: "other" }), { code: "ACCESS_DENIED" });
  assert.deepEqual(actions, ["reserve:submit-1", "prepare:development:写验收报告", "complete:submit-1"]);
  assert.deepEqual(requests, Array(3).fill("POST /internal/mcp/task-submit"));
});

test("结果未知时重复请求只检查预留，浏览器和错误绑定无法直接交办", async (t) => {
  const { gateway, upstreamPort, options, actions, grant } = await fixture(t, true);
  assert.ok(grant);
  const input = { projectId: "approved-project", requestId: "submit-2", goal: "整理指标", mode: "research" };
  options.failPrepare = true;
  await assert.rejects(gateway.call("task_submit", input), { code: "OUTCOME_UNKNOWN", requestId: input.requestId });
  options.failPrepare = false;
  await assert.rejects(gateway.call("task_submit", input), { code: "OUTCOME_UNKNOWN", requestId: input.requestId });
  const address = `http://127.0.0.1:${upstreamPort}/internal/mcp/task-submit`;
  const headers = { "content-type": "application/json", authorization: `Bearer ${fixtureToken}`, "x-yunfeng-project-binding": grant.binding.toString("hex") };
  for (const changedHeaders of [
    { origin: "http://127.0.0.1:1234" }, { "sec-fetch-site": "same-origin" },
    { "x-yunfeng-project-binding": "0".repeat(64) }, { authorization: "" },
  ]) {
    const denial = await fetch(address, { method: "POST", headers: { ...headers, ...changedHeaders } as Record<string, string>, body: JSON.stringify(input) });
    assert.equal(denial.status, 403);
    assert.deepEqual(await denial.json(), { code: "ACCESS_DENIED" });
  }
  const forbiddenBody = await fetch(address, { method: "POST", headers, body: JSON.stringify({ ...input, cwd: sensitive }) });
  assert.equal(forbiddenBody.status, 400);
  assert.deepEqual(await forbiddenBody.json(), { code: "INVALID_INPUT" });
  assert.deepEqual(actions, ["reserve:submit-2", "prepare:research:整理指标"]);
});
