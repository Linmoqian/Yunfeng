/* 通过任务命令、审批和公开快照验证个人工作流。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TaskState } from "../src/task/types.js";

const home = mkdtempSync(join(tmpdir(), "yf-isolated-"));
process.env.YUNFENG_AGENT_DIR = join(home, "agent");
process.env.YUNFENG_DATA_DIR = join(home, "data");
process.env.PI_OFFLINE = "1";
const { createTaskContextForDataDir } = await import("../src/task/task-context.js");
const { createMemoryContextForDataDir } = await import("../src/plugins/memory/index.js");
const { destroyAllSessions } = await import("../src/rpc-manager.js");
const { handleTaskCommands, handleTaskCreate, handleTaskGet, handleTaskInterventionResolve } = await import(
  "../src/task/task-routes.js"
);
after(() => rmSync(home, { recursive: true, force: true }));

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "yf-pa-"));
  const cwd = join(root, "project");
  mkdirSync(cwd);
  function restart() {
    globalThis.__yfContext = createTaskContextForDataDir(root);
    globalThis.__yfMemoryContext = createMemoryContextForDataDir(root);
  }
  restart();
  t.after(() => {
    destroyAllSessions();
    delete globalThis.__yfContext;
    delete globalThis.__yfMemoryContext;
    rmSync(root, { recursive: true, force: true });
  });
  return { cwd, restart };
}
async function task(id: string) {
  return ((await handleTaskGet(id)).body as { task: TaskState }).task;
}

test("任务创建时的工具上限不能被后续 setTools 扩大", async (t) => {
  const { cwd } = setup(t);
  const created = await handleTaskCreate({ cwd, allowedTools: [] });
  const { task: state } = created.body as { task: TaskState };
  assert.ok(state?.id);
  const result = await handleTaskCommands(state.id, { type: "setTools", toolNames: ["bash"] });
  assert.equal(result.status, 403);
});

test("选篇确认后只读取获准文件，证据与整体验收跨重启保留，旧批准无法重复使用", async (t) => {
  const { cwd, restart } = setup(t);
  writeFileSync(join(cwd, "one.txt"), "论文一：样本 42");
  const workflow = {
    version: 1,
    required: ["证据"],
    steps: [
      {
        id: "证据",
        action: "select",
        items: [
          { id: "甲", path: "one.txt", contains: "42" },
          { id: "乙", path: "missing.txt", contains: "test" },
        ],
      },
    ],
  };
  const result = await handleTaskCreate({ cwd, workflow });
  const { task: created } = result.body as { task: TaskState };
  assert.equal(created.status, "waiting_approval");
  assert.deepEqual(created.workflow?.results, []);
  const [requestId] = created.pendingApprovalIds;
  const approval = { decision: "approve", value: JSON.stringify(["甲"]) };
  assert.equal((await handleTaskInterventionResolve(created.id, requestId, approval)).status, 200);
  restart();
  const finished = await task(created.id);
  assert.equal(finished.status, "completed");
  assert.deepEqual(
    finished.workflow?.results.map((r) => r.id),
    ["甲"],
  );
  assert.match(finished.workflow!.results[0].excerpt, /样本 42/);
  assert.notEqual((await handleTaskInterventionResolve(created.id, requestId, approval)).status, 200);
});

test("重启后旧批准失效，手动恢复只重新请求未完成条目，失败不被标成成功", async (t) => {
  const { cwd, restart } = setup(t);
  writeFileSync(join(cwd, "one.txt"), "ready");
  const steps = ["one", "two"].map((id) => ({
    id,
    action: "select",
    items: [{ id, path: id + ".txt", contains: "ready" }],
  }));
  const result = await handleTaskCreate({ cwd, workflow: { version: 1, required: ["one", "two"], steps } });
  const id = (result.body as { task: TaskState }).task.id;
  const approve = (key: string, value: string) =>
    handleTaskInterventionResolve(id, key, { decision: "approve", value });
  await approve((await task(id)).pendingApprovalIds[0], "one");
  const expired = (await task(id)).pendingApprovalIds[0];
  restart();
  assert.equal((await approve(expired, "two")).status, 409);
  assert.equal((await handleTaskCommands(id, { type: "resumeWorkflow" })).status, 200);
  const current = await task(id);
  assert.equal(current.currentAction, "two");
  await approve(current.pendingApprovalIds[0], "two");
  const final = await task(id);
  assert.equal(final.status, "failed");
  assert.deepEqual(
    final.workflow!.results.map((r) => r.passed),
    [true, false],
  );
});

async function notification(cwd: string, trigger: unknown) {
  const result = await handleTaskCreate({
    cwd,
    workflow: {
      version: 1,
      trigger,
      required: ["提醒"],
      steps: [{ action: "notify", id: "提醒", message: "请核对本轮结果" }],
    },
  });
  assert.equal(result.status, 200);
  return (result.body as { task: TaskState }).task;
}

test("仅通知的手动规则必须显式启动，重复启动不能重复派发", async (t) => {
  const { cwd } = setup(t);
  const created = await notification(cwd, { kind: "manual" });
  assert.equal(created.status, "waiting_input");
  assert.equal((await handleTaskCommands(created.id, { type: "startWorkflow" })).status, 200);
  assert.equal((await handleTaskCommands(created.id, { type: "startWorkflow" })).status, 409);
  const state = await task(created.id);
  assert.equal(state.status, "completed");
  assert.deepEqual(
    state.workflow?.results.map((r) => r.excerpt),
    ["请核对本轮结果"],
  );
});

async function untilCompleted(id: string) {
  for (let i = 0; i < 100; i++) {
    const state = await task(id);
    if (state.status === "completed") return state;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail("触发未完成");
}

test("任务事件只通知一次，撤销的规则不响应后续完成事件", async (t) => {
  const { cwd } = setup(t);
  const source = await notification(cwd, { kind: "manual" });
  const trigger = { kind: "task", taskId: source.id };
  const enabled = await notification(cwd, trigger);
  const disabled = await notification(cwd, trigger);
  assert.equal((await handleTaskCommands(disabled.id, { type: "disableWorkflow" })).status, 200);
  await handleTaskCommands(source.id, { type: "startWorkflow" });
  assert.equal((await untilCompleted(enabled.id)).workflow!.results.length, 1);
  assert.equal((await task(disabled.id)).workflow!.results.length, 0);
});

test("文件内容相同不唤醒，内容改变才发送通知", async (t) => {
  const { cwd } = setup(t);
  const path = join(cwd, "progress.txt");
  writeFileSync(path, "begin");
  const state = await notification(cwd, { kind: "file", path: "progress.txt" });
  writeFileSync(path, "begin");
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal((await task(state.id)).status, "waiting_input");
  writeFileSync(path, "end");
  assert.equal((await untilCompleted(state.id)).workflow!.results.length, 1);
});

test("指定时点未到时不能提前启动，过期规则不补跑", async (t) => {
  const { cwd } = setup(t);
  const scheduled = await notification(cwd, { kind: "time", at: new Date(Date.now() + 1100).toISOString() });
  assert.equal((await handleTaskCommands(scheduled.id, { type: "startWorkflow" })).status, 409);
  assert.equal((await untilCompleted(scheduled.id)).workflow!.results.length, 1);
  const expired = await notification(cwd, { kind: "time", at: new Date(0).toISOString() });
  assert.equal(expired.status, "archived");
  assert.deepEqual(expired.workflow!.results, []);
});

test("失败步骤只生成有回执的候选，工程师的反馈保留原始失败事实", async (t) => {
  const { cwd } = setup(t);
  const workflow = {
    version: 1,
    required: ["报告"],
    steps: [{ id: "报告", action: "select", items: [{ id: "甲", path: "missing.txt", contains: "成功" }] }],
  };
  const { task: created } = (await handleTaskCreate({ cwd, workflow })).body as { task: TaskState };
  await handleTaskInterventionResolve(created.id, created.pendingApprovalIds[0], {
    decision: "approve",
    value: "甲",
  });
  const { memoryRoutes } = await import("../src/plugins/memory/routes.js");
  const routes = memoryRoutes(globalThis.__yfMemoryContext!.service);
  const list = () =>
    (
      routes.list({ path: "/memory", body: {}, method: "GET", query: new URLSearchParams({ project: cwd }) })
        .body as { memories: import("../src/plugins/memory/types.js").Memory[] }
    ).memories;
  assert.equal(list().length, 1);
  const original = list()[0];
  assert.equal(original.confidence, "candidate");
  assert.equal(original.refId, created.id);
  assert.match(original.content, /失败/);
  const res = await handleTaskCommands(created.id, { type: "feedback", message: "下次先检查文件是否存在" });
  assert.equal(res.status, 200);
  assert.equal(list()[0].content, original.content);
  assert.equal(list()[0].feedback, "下次先检查文件是否存在");
  assert.equal(list()[0].confidence, "candidate");
});

test("批准前远程目标变更时旧推送请求失效，两个本地裸库都不收到提交", async (t) => {
  const { cwd } = setup(t);
  const { execFileSync } = await import("node:child_process");
  const { handleTaskGitPush } = await import("../src/task/task-routes.js");
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  git("init", "-q", "-b", "main");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--allow-empty",
    "-qm",
    "fixture",
  );
  for (const dir of ["a.git", "b.git"]) git("init", "--bare", "-q", dir);
  git("remote", "add", "origin", "a.git");
  git("config", "branch.main.remote", "origin");
  const { task: created } = (await handleTaskCreate({ cwd })).body as { task: TaskState };
  const req = (await handleTaskGitPush(created.id)).body as { approvalRequestId: string };
  assert.ok(req.approvalRequestId);
  git("remote", "set-url", "origin", "b.git");
  const res = await handleTaskInterventionResolve(created.id, req.approvalRequestId, { decision: "approve" });
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(git("--git-dir=b.git", "branch", "--list"), "");
  assert.equal(git("--git-dir=a.git", "branch", "--list"), "");
  assert.equal(res.status, 409);
});

test("100 份资料处理到第 47 份后暂停，重启复核再继续，不重复写入已验收证据", async (t) => {
  const { cwd, restart } = setup(t);
  const items = Array.from({ length: 100 }, (_, i) => ({
    id: "paper-" + (i + 1),
    path: "paper-" + (i + 1) + ".txt",
    contains: "结论",
  }));
  for (const item of items) writeFileSync(join(cwd, item.path), "结论：" + item.id);
  const workflow = { version: 1, required: ["报告"], steps: [{ id: "报告", action: "select", items }] };
  const { task: created } = (await handleTaskCreate({ cwd, workflow })).body as { task: TaskState };
  const id = created.id;
  const read = async () =>
    handleTaskInterventionResolve(id, (await task(id)).pendingApprovalIds[0], {
      decision: "approve",
      value: items.map((item) => item.id),
    });
  const ongoing = read();
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if ((await task(id)).workflow!.results.length >= 47) break;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal((await handleTaskCommands(id, { type: "pauseWorkflow" })).status, 200);
  await ongoing;
  assert.equal((await task(id)).workflow!.results.length, 47);
  restart();
  await handleTaskCommands(id, { type: "resumeWorkflow" });
  await read();
  const finished = await task(id);
  assert.equal(finished.status, "completed");
  assert.deepEqual(
    finished.workflow!.results.map((r) => r.id),
    items.map((i) => i.id),
  );
});

test("授权为通知的工作流不能调用任务 Git 写入接口", async (t) => {
  const { cwd } = setup(t);
  const workflow = await notification(cwd, { kind: "manual" });
  const { handleTaskGitPush, handleTaskGitCommit } = await import("../src/task/task-routes.js");
  assert.equal((await handleTaskGitPush(workflow.id)).status, 403);
  assert.equal((await handleTaskGitCommit(workflow.id, { message: "feat: 写入仓库" })).status, 403);
  assert.deepEqual((await task(workflow.id)).pendingApprovalIds, []);
});

test("已发出的流程通知可从任务对话重读", async (t) => {
  const { cwd } = setup(t);
  const state = await notification(cwd, { kind: "manual" });
  await handleTaskCommands(state.id, { type: "startWorkflow" });
  const { handleTaskConversation } = await import("../src/task/task-routes.js");
  const result = await handleTaskConversation(state.id, new URLSearchParams());
  assert.deepEqual(
    (result.body as { context?: { messages: { content: string }[] } }).context?.messages.map((m) => m.content),
    ["请核对本轮结果"],
  );
});

test("旧会话入口不能绕过受限任务的工具授权", async (t) => {
  const { cwd } = setup(t);
  const { task: created } = (await handleTaskCreate({ cwd, allowedTools: [] })).body as { task: TaskState };
  const { handleAgentCommand } = await import("../src/routes.js");
  for (const command of [
    { type: "set_tools", toolNames: ["bash"] },
    { type: "bash", command: "echo test" },
    { type: "fork", entryId: "invalid" },
  ]) {
    assert.equal((await handleAgentCommand(created.sessionId, command)).status, 403);
  }
  assert.equal((await handleTaskCommands(created.id, { type: "fork", entryId: "invalid" })).status, 403);
});

test("规则只能响应注册后的完成事件，完成前未注册的规则不因改名而触发", async (t) => {
  const { cwd } = setup(t);
  const source = await notification(cwd, { kind: "manual" });
  await handleTaskCommands(source.id, { type: "startWorkflow" });
  const listener = await notification(cwd, { kind: "task", taskId: source.id });
  const { handleTaskPatch } = await import("../src/task/task-routes.js");
  assert.equal((await handleTaskPatch(source.id, { name: "已归档报告" })).status, 200);
  assert.deepEqual((await task(listener.id)).workflow!.results, []);
  await handleTaskCommands(listener.id, { type: "disableWorkflow" });
});

test("SSE 重连只补发一次已提交的通知，重放不会再次启动动作", async (t) => {
  const { cwd } = setup(t);
  const created = await notification(cwd, { kind: "manual" });
  const { handleTaskEvents } = await import("../src/task/task-routes.js");
  function replay(after: number) {
    const events: { type: string; seq: number }[] = [];
    const route = handleTaskEvents(created.id, new URLSearchParams(), String(after));
    const close = route.stream!(
      (frame) => {
        const data = frame.split("\n").find((line) => line.startsWith("data: "));
        if (data) events.push(JSON.parse(data.slice(6)));
      },
      () => {},
    );
    close?.();
    return events;
  }
  await handleTaskCommands(created.id, { type: "startWorkflow" });
  const events = replay(0);
  const notices = events.filter((e) => e.type === "message_completed");
  assert.equal(notices.length, 1);
  assert.equal(replay(notices[0].seq).filter((e) => e.type === "message_completed").length, 0);
  assert.equal((await task(created.id)).workflow!.results.length, 1);
});
