/* 通过独立 Server 的公开任务接口验证触发器重建。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { start } from "../scripts/personal-server.mjs";

test("重启后重建文件触发器，只响应新鲜变化", { timeout: 60000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "yf-watch-"));
  let server = await start(root);
  try {
    const file = join(server.cwd, "state.txt");
    writeFileSync(file, "before");
    const { task } = await server.api("tasks", {
      cwd: server.cwd,
      workflow: {
        version: 1,
        trigger: { kind: "file", path: "state.txt" },
        required: ["check"],
        steps: [{ action: "notify", id: "check", message: "文件发生变化" }],
      },
    });
    await server.stop();
    server = await start(root);
    writeFileSync(file, "after");
    for (let i = 0; i < 40; i++) {
      if ((await server.api("tasks/" + task.id)).task.status === "completed") return;
      await sleep(100);
    }
    assert.fail("重启后未触发");
  } finally {
    await server.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test("进程中断后须重新审批，保留已记录的证据且不重读已完成的条目", { timeout: 90000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "yf-crash-"));
  let server = await start(root);
  try {
    const items = Array.from({ length: 100 }, (_, i) => ({
      id: String(i + 1),
      path: i + 1 + ".txt",
      contains: "证据",
    }));
    for (const item of items) writeFileSync(join(server.cwd, item.path), "证据 " + item.id);
    const { task } = await server.api("tasks", {
      cwd: server.cwd,
      workflow: {
        version: 1,
        required: ["read"],
        steps: [{ action: "select", id: "read", items }],
      },
    });
    const path = "tasks/" + task.id;
    const approve = (id: string) =>
      server.api(path + "/interventions/" + id, { decision: "approve", value: items.map((i) => i.id) });
    const interrupted = approve(task.pendingApprovalIds[0]).catch(() => null);
    for (let i = 0; i < 500; i++) {
      if ((await server.api(path)).task.workflow.results.length >= 47) break;
    }
    await server.stop();
    await interrupted;
    server = await start(root);
    const saved = (await server.api(path)).task;
    const n = saved.workflow.results.length;
    assert.ok(n >= 47 && n < 100, "应当在第 47 份之后、结束前中断");
    assert.equal(saved.status, "waiting_input");
    assert.deepEqual(saved.pendingApprovalIds, []);
    console.log("中断后恢复已有证据数量", n);
    await server.api(path + "/commands", { type: "resumeWorkflow" });
    const pending = (await server.api(path)).task;
    assert.equal(pending.status, "waiting_approval");
    assert.notEqual(pending.pendingApprovalIds[0], task.pendingApprovalIds[0]);
    await approve(pending.pendingApprovalIds[0]);
    const finished = (await server.api(path)).task;
    assert.deepEqual(finished.workflow.results.slice(0, n), saved.workflow.results);
    assert.deepEqual(
      finished.workflow.results.map((r: { id: string }) => r.id),
      items.map((i) => i.id),
    );
    assert.equal(finished.status, "completed");
  } finally {
    await server.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
