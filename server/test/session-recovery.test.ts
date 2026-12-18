/* 首轮认证失败回归：未落盘历史只读、身份持久化与重启恢复，不发送模型请求。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const root = mkdtempSync(join(tmpdir(), "yf-session-recovery-"));
process.env.YUNFENG_AGENT_DIR = join(root, "agent");
process.env.YUNFENG_DATA_DIR = join(root, "data");
process.env.PI_OFFLINE = "1";
const { SessionManager } = await import("../src/agent/sdk.js");
const { persistSessionIdentity } = await import("../src/agent/session-file.js");
const { cacheSessionPath, invalidateSessionListCache, invalidateSessionPathCache } = await import("../src/session-reader.js");
const { startRpcSession, getRpcSession, destroyAllSessions, AgentSessionWrapper } = await import("../src/rpc-manager.js");
const { handleTaskConversation, handleTaskCommands } = await import("../src/task/task-routes.js");
const { handleSessionContext } = await import("../src/routes.js");
const { getTaskContext } = await import("../src/task/task-context.js");
const { isUnwrittenTaskSession } = await import("../src/task/unwritten-session.js");
after(() => { destroyAllSessions(); rmSync(root, { recursive: true, force: true }); });

async function failedTask() {
  const context = getTaskContext();
  const task = context.store.create({ sessionId: randomUUID(), cwd: root, title: "认证失败", source: "task" });
  context.store.update(task.id, (state) => { state.status = "failed"; state.attentionReason = "No API key found for the selected model."; });
  await context.hub.emit(task.id, "run_failed", { reason: "prompt_error", action: task.attentionReason });
  cacheSessionPath(task.sessionId, join(root, `${task.sessionId}.jsonl`));
  return task;
}

test("首轮认证失败的旧缓存路径返回空历史，不启动 Agent 或创建文件", async () => {
  const task = await failedTask();
  const result = await handleTaskConversation(task.id, new URLSearchParams());
  assert.equal(result.status, 200);
  assert.deepEqual((result.body as { context: { messages: unknown[] } }).context.messages, []);
  assert.equal(getRpcSession(task.sessionId), undefined);
  assert.equal(existsSync(join(root, `${task.sessionId}.jsonl`)), false);
  assert.equal(getTaskContext().store.get(task.id)?.status, "failed");
});

test("首次认证失败任务显式恢复保持原 ID，运行时销毁与缓存清空后仍可恢复", async () => {
  const task = await failedTask(), initialTaskCount = getTaskContext().store.findAll().length;
  assert.equal((await handleTaskCommands(task.id, { type: "getQueue" })).status, 200);
  const session = getRpcSession(task.sessionId)!;
  assert.ok(session);
  assert.equal(JSON.parse(readFileSync(session.sessionFile, "utf8").split("\n")[0]).id, task.sessionId);
  session.destroy(); invalidateSessionPathCache(task.sessionId); invalidateSessionListCache();
  assert.equal(getRpcSession(task.sessionId), undefined);
  assert.equal((await handleTaskCommands(task.id, { type: "getQueue" })).status, 200);
  assert.equal(getRpcSession(task.sessionId)?.sessionId, task.sessionId);
  assert.equal(getTaskContext().store.findAll().length, initialTaskCount);
  // 用明确失败的替身 prompt 验证恢复后的事件桥；不向真实模型发请求。
  const resumed = getRpcSession(task.sessionId)!;
  resumed.inner.prompt = async () => { throw new Error("No API key found for the selected model."); };
  await resumed.send({ type: "prompt", message: "测试恢复事件" });
  for (let i = 0; i < 100 && getTaskContext().store.readEvents(task.id).filter((event) => event.type === "run_failed").length < 2; i++) await delay(10);
  assert.equal(getTaskContext().store.readEvents(task.id).filter((event) => event.type === "run_failed").length, 2);
  getRpcSession(task.sessionId)?.destroy();
});

test("新会话在注册时落盘，首条 SDK 消息不会重复建文件或改变身份", async () => {
  const result = await startRpcSession(`__test__${randomUUID()}`, "", root, { toolNames: [] });
  const session = result.session;
  assert.ok(existsSync(session.sessionFile));
  const manager = session.inner.sessionManager;
  manager.appendMessage({ role: "user", content: "本地持久化测试，不发送模型", timestamp: Date.now() });
  const reopened = SessionManager.open(session.sessionFile);
  assert.equal(reopened.getSessionId(), result.realSessionId);
  assert.equal(reopened.buildSessionContext().messages.length, 1);
  session.destroy();
});

test("已有回复的历史缺失不能当作首轮空会话，未知会话不创建文件", async () => {
  const task = await failedTask(), context = getTaskContext();
  await context.hub.emit(task.id, "message_completed", {});
  assert.equal(isUnwrittenTaskSession(task, context.store.readEvents(task.id)), false);
  assert.equal((await handleTaskConversation(task.id, new URLSearchParams())).status, 404);
  assert.equal((await handleTaskCommands(task.id, { type: "getQueue" })).status, 404);
  assert.equal((await handleSessionContext(randomUUID(), new URLSearchParams())).status, 404);
  assert.equal(getRpcSession(task.sessionId), undefined);
});

test("损坏或空历史保留文件并报告失败，不被恢复路径覆盖", async () => {
  const task = await failedTask(), file = join(root, `${task.sessionId}.jsonl`);
  for (const value of ["not-json", ""]) {
    writeFileSync(file, value);
    assert.equal((await handleTaskConversation(task.id, new URLSearchParams())).status, 500);
    assert.equal(readFileSync(file, "utf8"), value);
  }
});

test("尚未落盘但仍存活的会话从内存读取，不产生随机身份", async () => {
  const manager = SessionManager.create(root, join(root, "memory"));
  const id = manager.getSessionId(), file = manager.getSessionFile()!;
  const wrapper = new AgentSessionWrapper({ sessionId: id, sessionFile: file, sessionManager: manager } as never);
  globalThis.__piSessions!.set(id, wrapper); cacheSessionPath(id, file);
  try {
    assert.equal((await handleSessionContext(id, new URLSearchParams())).status, 200);
    assert.equal(manager.getSessionId(), id);
    assert.equal(existsSync(file), false);
    persistSessionIdentity(manager);
    assert.equal(SessionManager.open(file).getSessionId(), id);
  } finally { globalThis.__piSessions!.delete(id); }
});
