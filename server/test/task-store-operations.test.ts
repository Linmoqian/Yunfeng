/* 验证任务交办记录和科研唤起的持久化与恢复。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { ResearchEvent } from "../src/research/hooks/types.js";
import { acquireTaskExecutionHost } from "../src/task/internal-operation-store.js";
import { TaskStore, statePath } from "../src/task/task-store.js";

const initialTime = "2026-11-30T01:00:00.000Z";

function fixture(test: TestContext) {
  const dataDir = mkdtempSync(join(tmpdir(), "yf-task-operations-"));
  test.after(() => rmSync(dataDir, { recursive: true, force: true }));
  let now = initialTime;
  const reopen = () => new TaskStore({ dataDir, now: () => now });
  return { dataDir, reopen, clock: (value: string) => { now = value; } };
}

function createTask(store: TaskStore, title: string) {
  return store.create({ title, sessionId: title, cwd: ".", source: "task" });
}

test("交办同键创建资格只给一次，未确认记录跨重启保留", (t) => {
  const { dataDir, reopen } = fixture(t);
  const first = reopen();
  const second = reopen();
  const scope = "task.submit:user-a:project-a";
  const request = "request-1";

  assert.deepEqual(first.reserveSubmission(scope, request, "fingerprint"), { status: "reserved" });
  assert.deepEqual(second.reserveSubmission(scope, request, "fingerprint"), { status: "pending" });
  assert.deepEqual(second.reserveSubmission(scope, request, "other"), { status: "conflict" });
  assert.deepEqual(second.reserveSubmission("task.submit:user-a:project-b", request, "other"), { status: "reserved" });
  assert.throws(() => first.completeSubmission(scope, request, "missing-task"), /任务尚未保存/);
  assert.deepEqual(reopen().reserveSubmission(scope, request, "fingerprint"), { status: "pending" });

  const task = createTask(first, "交办结果");
  const other = createTask(first, "其他结果");
  assert.throws(() => first.completeSubmission(scope, "missing-request", task.id), /缺少预留/);
  const db = new DatabaseSync(join(dataDir, "task-operations.sqlite"));
  try {
    db.exec(`CREATE TRIGGER reject_receipt BEFORE UPDATE ON submission_request
      BEGIN SELECT RAISE(ABORT, 'receipt write interrupted'); END;`);
    assert.throws(() => first.completeSubmission(scope, request, task.id), /receipt write interrupted/);
    assert.deepEqual(reopen().reserveSubmission(scope, request, "fingerprint"), { status: "pending" });
    db.exec("DROP TRIGGER reject_receipt");
  } finally { db.close(); }
  first.completeSubmission(scope, request, task.id);
  const restarted = reopen();
  restarted.completeSubmission(scope, request, task.id);
  assert.throws(() => restarted.completeSubmission(scope, request, other.id), /其他任务回执/);
  assert.deepEqual(restarted.reserveSubmission(scope, request, "fingerprint"), { status: "committed", taskId: task.id });
  assert.deepEqual(restarted.reserveSubmission(scope, request, "other"), { status: "conflict" });
});

test("唤起键去重，时间和领取 token 保护同一条意图", (t) => {
  const { reopen, clock } = fixture(t);
  const first = reopen();
  const taskId = createTask(first, "待唤起").id;
  const anotherId = createTask(first, "另一个待唤起").id;
  const second = reopen();
  const event: ResearchEvent = { id: "event-1", kind: "lifecycle", action: "recovered", occurredAt: initialTime };
  const key = "recovery:goal-1";
  const future = "2026-11-30T02:00:00.000Z";
  assert.throws(() => first.registerWakeIntent("missing-task", key, event), /任务不存在/);
  assert.throws(() => first.registerWakeIntent(taskId, key, event, "invalid"), /唤起时间无效/);
  assert.equal(first.registerWakeIntent(taskId, key, event, future), true);
  assert.equal(second.registerWakeIntent(taskId, key, { ...event, id: "duplicate" }), false);
  assert.equal(second.registerWakeIntent(anotherId, key, event), true);
  assert.deepEqual(second.listWakeIntents(taskId), [{ taskId, key, event, availableAt: future }]);
  assert.deepEqual(first.listWakeIntents().map((intent) => intent.taskId), [anotherId, taskId]);
  assert.equal(second.claimWakeIntent(taskId, key), undefined);

  clock(future);
  const claim = first.claimWakeIntent(taskId, key)!;
  assert.equal(claim.event.id, event.id);
  assert.equal(second.claimWakeIntent(taskId, key), undefined);
  assert.equal(second.settleWakeIntent(taskId, key, "invalid-token", "complete"), false);
  assert.equal(first.settleWakeIntent(taskId, key, claim.claimToken, "retry"), true);
  const retry = second.claimWakeIntent(taskId, key)!;
  assert.notEqual(retry.claimToken, claim.claimToken);

  const restarted = reopen();
  assert.deepEqual(restarted.listWakeIntents(taskId), []);
  assert.equal(restarted.recoverWakeIntents(), 1);
  const recovered = restarted.claimWakeIntent(taskId, key)!;
  assert.notEqual(recovered.claimToken, retry.claimToken);
  assert.equal(second.settleWakeIntent(taskId, key, retry.claimToken, "complete"), false);
  assert.equal(restarted.settleWakeIntent(taskId, key, recovered.claimToken, "complete"), true);
  assert.equal(reopen().registerWakeIntent(taskId, key, event), false);
  assert.deepEqual(reopen().listWakeIntents(taskId), []);
});

test("内部数据库独立初始化，旧任务保持可读且拒绝更新版本的内部库", (t) => {
  const { reopen, dataDir } = fixture(t);
  const first = reopen();
  const oldTask = createTask(first, "旧任务");
  const researchTask = createTask(first, "旧科研任务");
  first.update(researchTask.id, (task) => {
    task.mode = "research";
    task.autonomy = {
      schemaVersion: 1, goal: task.title, phase: "WAITING", cycle: 1, maxCycles: 20, reason: "等待",
      permissions: { commands: [], writeRoots: [] },
    };
  });
  const previousState = readFileSync(statePath(dataDir, oldTask.id), "utf8");
  const internalFile = join(dataDir, "task-operations.sqlite");
  assert.equal(existsSync(internalFile), false);
  const reopened = reopen();
  assert.deepEqual(reopened.get(oldTask.id), oldTask);
  assert.deepEqual(reopened.get(researchTask.id), researchTask);
  assert.deepEqual(reopened.reserveSubmission("scope", "request", "fingerprint"), { status: "reserved" });
  assert.equal(readFileSync(statePath(dataDir, oldTask.id), "utf8"), previousState);
  assert.deepEqual(reopen().get(researchTask.id), researchTask);

  const db = new DatabaseSync(internalFile);
  try { db.exec("DROP TABLE task_execution_host; PRAGMA user_version=1"); } finally { db.close(); }
  const release = acquireTaskExecutionHost(dataDir);
  release();
  assert.deepEqual(reopen().reserveSubmission("scope", "request", "fingerprint"), { status: "pending" });

  const future = new DatabaseSync(internalFile);
  try { future.exec("PRAGMA user_version=3"); } finally { future.close(); }
  const incompatible = reopen();
  assert.deepEqual(incompatible.get(oldTask.id), oldTask);
  assert.throws(() => incompatible.listWakeIntents(), /数据库版本较新/);
});

test("执行宿主核对真实进程，只有明确退出后才允许重建", async (t) => {
  const { dataDir } = fixture(t);
  const releaseOriginal = acquireTaskExecutionHost(dataDir);
  assert.throws(() => acquireTaskExecutionHost(dataDir), /已有执行宿主/);
  releaseOriginal();

  const child = spawn(process.execPath, ["-e", "process.stdin.resume()"], { stdio: ["pipe", "ignore", "ignore"] });
  const exited = once(child, "exit");
  let releaseCurrent: (() => void) | undefined;
  try {
    await once(child, "spawn");
    assert.ok(child.pid);
    const db = new DatabaseSync(join(dataDir, "task-operations.sqlite"));
    try {
      db.prepare("INSERT INTO task_execution_host(singleton, host, pid, owner_token) VALUES (1, ?, ?, ?)")
        .run(hostname(), child.pid, "child-fixture");
      assert.throws(() => acquireTaskExecutionHost(dataDir), /已有执行宿主/);
      child.stdin!.end();
      assert.deepEqual(await exited, [0, null]);

      db.prepare("UPDATE task_execution_host SET host=? WHERE singleton=1").run("other-host");
      assert.throws(() => acquireTaskExecutionHost(dataDir), /退出状态无法确认/);
      db.prepare("UPDATE task_execution_host SET host=? WHERE singleton=1").run(hostname());

      releaseCurrent = acquireTaskExecutionHost(dataDir);
      const owner = db.prepare("SELECT pid, owner_token FROM task_execution_host WHERE singleton=1").get();
      assert.equal(owner?.pid, process.pid);
      assert.notEqual(owner?.owner_token, "child-fixture");
      releaseOriginal();
      assert.throws(() => acquireTaskExecutionHost(dataDir), /已有执行宿主/);
    } finally { db.close(); }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.stdin?.end();
    await exited.catch(() => {});
    releaseCurrent?.();
  }
  acquireTaskExecutionHost(dataDir)();
});
