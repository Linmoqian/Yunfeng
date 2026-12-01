/* 核对科研观察的自动记忆范围及旧数据的人工查阅。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MemoryService } from "../src/plugins/memory/service.js";
import { MemoryStore } from "../src/plugins/memory/store.js";
import { ProjectCore } from "../src/research/core.js";
import { JobExecutor } from "../src/research/executor.js";
import { TaskStore } from "../src/task/task-store.js";

test("科研观察按来源和项目筛选记忆，旧推断保留人工查阅", async () => {
  const root = await mkdtemp(join(tmpdir(), "yf-research-memory-"));
  try {
    await mkdir(join(root, "project"));
    const cwd = await realpath(join(root, "project"));
    const dataDir = join(root, "data");
    const tasks = new TaskStore({ dataDir });
    const task = tasks.create({ sessionId: "research-memory", cwd, title: "验证科研记忆", source: "task" });
    tasks.update(task.id, (state) => {
      state.mode = "research";
      state.autonomy = {
        schemaVersion: 1, goal: task.title, phase: "OBSERVING", cycle: 0, maxCycles: 20, reason: "观察",
        permissions: { commands: [], writeRoots: [] },
      };
    });
    const memory = new MemoryService(new MemoryStore({ dataDir }));
    const preference = memory.add({ kind: "preference", content: "交接附检验记录" }, { source: "user_explicit" });
    const projectFact = memory.add({ kind: "project_fact", content: "用独立验证集复查" },
      { source: "user_explicit", scope: "project", projectKey: cwd });
    memory.add({ kind: "project_fact", content: "另一项目的私有约定" },
      { source: "user_explicit", scope: "project", projectKey: join(root, "another") });
    memory.add({ kind: "project_fact", content: "没有明确项目归属的结论" }, { source: "user_explicit" });
    const pending = memory.add({ kind: "episode", content: "尚未审核的候选", lesson: "尚待验证" },
      { source: "agent_inferred", scope: "project", projectKey: cwd });
    const autoPromoted = memory.add({ kind: "episode", content: "仅因使用次数晋升的历史经验", lesson: "尚待复核" },
      { source: "agent_inferred", scope: "project", projectKey: cwd });
    for (let count = 0; count < 3; count++) memory.touch(autoPromoted.id);
    assert.equal(memory.get(autoPromoted.id)?.confidence, "confirmed");
    for (let count = 0; count < 8; count++) {
      const observed = memory.add({ kind: "project_fact", content: `旧格式的观察 ${count}` },
        { source: "observed", scope: "project", projectKey: cwd });
      memory.confirm(observed.id);
      assert.equal(memory.get(observed.id)?.confidence, "confirmed");
    }

    const core = new ProjectCore(() => task, async () => { throw new Error("观察阶段无需调用模型"); },
      memory, new JobExecutor(), new AbortController().signal, async () => {});
    assert.deepEqual((await core.observe()).memory, [projectFact, preference]);
    assert.ok(memory.list({ projectKey: cwd }).some((item) => item.id === pending.id));
    assert.ok(memory.list({ projectKey: cwd }).some((item) => item.id === autoPromoted.id));

    assert.equal(memory.forget(projectFact.id), true);
    assert.deepEqual((await core.observe()).memory, [preference]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
