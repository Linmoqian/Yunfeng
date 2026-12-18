// 通过隔离 Server 的真实任务接口核对本机团队指派与待接单边界。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "../scripts/personal-server.mjs";

const assignment = {
  assignmentId: "review-1",
  memberId: "00000000-0000-4000-8000-000000000001",
  nodeId: "00000000-0000-4000-8000-000000000002",
};
const message = "复核已提交的实验报告";

type Server = Awaited<ReturnType<typeof start>>;

async function isolated(check: (server: Server, root: string, restart: () => Promise<Server>) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), "yf-assignment-"));
  let server: Server | undefined;
  async function restart() {
    await server?.stop();
    server = await start(root);
    return server;
  }
  try {
    await check(await restart(), root, restart);
  } finally {
    await server?.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

test("正式指派登记成员与宿主，保持待接受且不启动开发会话", async t => {
  await isolated(async server => {
    const { task, sessionId } = await server.api("tasks", { cwd: server.cwd, assignment, message });
    assert.equal(task.runtime?.business, "team");
    assert.deepEqual(task.assignment, { ...assignment, message, status: "pending" });
    assert.equal(task.status, "waiting_input");
    assert.ok(task.id && sessionId && task.id !== sessionId);
    assert.equal(sessionId, task.sessionId);
    assert.deepEqual((await server.api("agent/running")).runningSessionIds, []);

    await t.test("待接单任务不能触发仓库写操作和推送审批", async () => {
      const path = "tasks/" + task.id + "/git";
      await assert.rejects(server.api(path + "/commit", { message: "test: 待接单保护" }), /403.*workflow_forbidden/);
      await assert.rejects(server.api(path, {}), /403.*workflow_forbidden/);
      assert.equal((await server.api("tasks/" + task.id)).task.lastEventSeq, task.lastEventSeq);
    });
    await t.test("待接单任务的能力查询不提供模型和工具", async () => {
      const result = await server.api("tasks/" + task.id + "/capabilities");
      assert.deepEqual(result.capabilities, { model: null, thinkingLevel: null, activeTools: [], tools: [] });
    });
    await t.test("只读会话展示原指派内容，不查找或创建 Pi 会话", async () => {
      const { context } = await server.api("tasks/" + task.id + "/conversation");
      assert.deepEqual(context.messages, [{ id: task.id, role: "user", content: message }]);
      assert.deepEqual(context.entryIds, [task.id]);
      assert.deepEqual((await server.api("agent/running")).runningSessionIds, []);
    });
    await t.test("普通命令和工作流命令都不能启动或结束待接单任务", async () => {
      const path = "tasks/" + task.id;
      for (const type of ["prompt", "steer", "retry", "complete", "startWorkflow", "feedback", "accept"]) {
        await assert.rejects(server.api(path + "/commands", { type, message }), /409.*assignment_pending/);
      }
      const saved = (await server.api(path)).task;
      assert.equal(saved.lastEventSeq, task.lastEventSeq);
      assert.equal(saved.status, "waiting_input");
      assert.deepEqual((await server.api("agent/running")).runningSessionIds, []);
    });
  });
});

test("拒绝伪造接单结果、无效标识和混入可执行参数的指派", async () => {
  await isolated(async server => {
    const request = { cwd: server.cwd, assignment, message };
    const file = join(server.cwd, "input.txt");
    writeFileSync(file, "demo");
    for (const change of [
      { assignment: { ...assignment, status: "accepted" } },
      { assignment: { ...assignment, assignmentId: "../escape" } },
      { assignment: { ...assignment, assignmentId: "x".repeat(129) } },
      { assignment: { ...assignment, nodeId: "local" } },
      { assignment: { ...assignment, memberId: null } },
      { assignment: null }, { cwd: undefined }, { cwd: " " }, { message: " " }, { cwd: file },
      { mode: "research" }, { workflow: {} }, { sessionId: "forged" }, { allowedTools: ["write"] },
    ]) {
      await assert.rejects(server.api("tasks", { ...request, ...change }), /400.*invalid_assignment/);
    }
    assert.equal((await server.api("tasks")).total, 0);
    assert.deepEqual((await server.api("agent/running")).runningSessionIds, []);
  });
});

test("冒用原指派号更改成员、宿主、项目或完整诉求均被拒绝", async () => {
  await isolated(async (server, root) => {
    const request = { cwd: server.cwd, assignment, message: message.repeat(12) };
    const { task } = await server.api("tasks", request);
    const other = "00000000-0000-4000-8000-000000000003";
    for (const change of [
      { message: request.message + "改写结论" },
      { assignment: { ...assignment, memberId: other } },
      { assignment: { ...assignment, nodeId: other } },
      { cwd: join(root, "B") },
    ]) {
      await assert.rejects(server.api("tasks", { ...request, ...change }), /409.*assignment_conflict/);
    }
    assert.deepEqual((await server.api("tasks/" + task.id)).task.assignment, task.assignment);
    assert.equal((await server.api("tasks")).total, 1);
  });
});

test("并发重投和重启重投只登记一次，重命名显示标题不改变派工事实", async () => {
  await isolated(async (server, _root, restart) => {
    const request = { cwd: server.cwd, assignment, message };
    const [first, second] = await Promise.all([server.api("tasks", request), server.api("tasks", request)]);
    assert.equal(second.task.id, first.task.id);
    assert.equal(second.task.lastEventSeq, first.task.lastEventSeq);
    const path = "tasks/" + first.task.id;
    const renamed = await server.api(path, { name: "显示名" }, "PATCH");
    assert.ok(renamed.task.runtime.version > first.task.runtime.version);
    const resumed = await restart();
    const saved = await resumed.api(path);
    const replay = await resumed.api("tasks", request);
    assert.equal(replay.sessionId, first.sessionId);
    assert.equal(replay.task.runtime.workflowId, first.task.runtime.workflowId);
    assert.equal(replay.task.runtime.runId, first.task.runtime.runId);
    assert.equal(replay.task.runtime.goalId, first.task.runtime.goalId);
    assert.equal(replay.task.runtime.version, saved.task.runtime.version);
    assert.equal(replay.task.lastEventSeq, saved.task.lastEventSeq);
    assert.equal(replay.task.title, "显示名");
    assert.equal(replay.task.assignment.message, message);
    assert.equal((await resumed.api("tasks")).total, 1);
  });
});
