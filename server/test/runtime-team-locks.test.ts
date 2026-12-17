// 同用户不同数据目录的真实 Server 竞争项目资源，覆盖别名、恢复和回收。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { teamLab } from "./runtime-team-lab.js";

type Flow = Awaited<ReturnType<typeof teamLab>>;
async function writer(f: Flow, url: () => string, taskId: string, key: string, expiresAt = Date.now() + 120_000) {
  const change = () => ({ taskId, requestId: crypto.randomUUID() });
  await f.owner.member.teamTask(url(), { action: "propose", ...change(), purpose: "复核基线", requirement: "交付摘要",
    expiresAt, cost: 1, resource: { key, mode: "write" } });
  return {
    claim: () => f.worker.member.teamTask(url(), { action: "accept", ...change() }),
    release: () => f.owner.member.teamTask(url(), { action: "cancel", ...change(), reason: "释放" }),
    change, url,
  };
}

test("不同数据目录并发争用同一项目，改名或目录链接无法绕开，重启保留且取消释放", async t => {
  const f = await teamLab(t);
  const peer = await f.peer();
  const alias = join(f.home, "alias");
  symlinkSync(f.cwd, alias, process.platform === "win32" ? "junction" : "dir");
  const assignment = { assignmentId: "shared", memberId: f.worker.id, nodeId: f.node.nodeId };
  const a = await f.create(assignment.assignmentId);
  const { task: b } = await peer.api("tasks", { cwd: alias, message: "复核基线", assignment });
  const contenders = [await writer(f, f.url, a.id, "first"), await writer(f, () => peer.url, b.id, "second")];
  const claims = await Promise.allSettled(contenders.map(job => job.claim()));
  assert.equal(claims.filter(r => r.status === "fulfilled").length, 1);
  const win = claims.findIndex(r => r.status === "fulfilled");
  const held = contenders[win], blocked = contenders[1 - win];
  await f.restart();
  await assert.rejects(blocked.claim(), /team_resource_busy/);
  await held.release();
  assert.equal((await blocked.claim()).assignment.status, "accepted");
});

test("用户私有目录被链接替换时拒绝登记资源，目标目录没有写入", async t => {
  const f = await teamLab(t);
  const linked = join(f.home, "foreign");
  mkdirSync(linked);
  const parent = join(f.home, ".lin");
  if (existsSync(parent)) renameSync(parent, join(f.home, "private"));
  symlinkSync(linked, parent, process.platform === "win32" ? "junction" : "dir");
  const task = await f.create("link");
  await assert.rejects(writer(f, f.url, task.id, "scope"), /team_forbidden/);
  assert.deepEqual(readdirSync(linked), []);
});

test("交接途中仍保留原锁，授权到期后新任务能接手且旧所有者不得恢复", async t => {
  const f = await teamLab(t);
  const next = await f.node.register("接手", "contributor", f.owner.id);
  const waiting = await writer(f, f.url, (await f.create("waiting")).id, "waiting");
  const { id } = await f.create("owner");
  const expiresAt = Date.now() + 2_000;
  const original = await writer(f, f.url, id, "other", expiresAt);
  const { assignment } = await original.claim();
  const { generation, id: executionId } = assignment.execution!;
  const moved = await f.owner.member.teamTask(f.url(), {
    ...original.change(), action: "handoff", executionId, generation, nextMemberId: next.id, reason: "接手" });
  await assert.rejects(waiting.claim(), /team_resource_busy/);
  await next.member.teamTask(f.url(), { action: "accept", ...original.change(), revision: moved.receipt.id });
  await assert.rejects(waiting.claim(), /team_resource_busy/);
  await setTimeout(expiresAt - Date.now() + 5);
  assert.equal((await waiting.claim()).assignment.status, "accepted");
  await assert.rejects(original.release(), /team_expired/);
  await assert.rejects(next.member.teamTask(f.url(), { action: "execute", ...original.change(),
    executionId, generation: generation + 1 }), /team_expired/);
});
