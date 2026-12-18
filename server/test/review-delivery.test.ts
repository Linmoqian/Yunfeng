// 从科研服务验收综述正文与交付文件。
// Created on 2026-12-18
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTaskContextForDataDir } from "../src/task/task-context.js";
import { createMemoryContextForDataDir } from "../src/plugins/memory/index.js";
import { ResearchService } from "../src/research/service.js";
import { setTimeout as delay } from "node:timers/promises";

for (const length of [3000, 50]) {
  test("综述按正文汉字数验收，实测 " + length, async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "yf-writing-")));
    const data = join(root, "data"), context = createTaskContextForDataDir(data);
    const body = "# 病毒学史\n\n" + "史".repeat(length) + "[1][2][3]";
    const service = new ResearchService(context, createMemoryContextForDataDir(data).service, () => async () => body);
    try {
      const task = await service.create(root, "写一篇病毒学论文综述，3k字", undefined, {});
      for (let i = 0; i < 500 && !["FAILED", "PAUSED", "COMPLETED"].includes(task.autonomy!.phase); i++) await delay(30);
      const messages = service.conversation(task.id).context.messages;
      const article = messages.find(row => row.content.startsWith("# "))?.content;
      if (length < 2700) {
        assert.notEqual(task.autonomy!.phase, "COMPLETED");
        assert.match(task.autonomy!.reason, /字/);
        assert.equal(article, undefined);
        return;
      }
      assert.equal(task.autonomy!.phase, "COMPLETED", task.autonomy!.reason);
      assert.ok(article?.includes("## 参考文献"));
      assert.equal(await readFile(join(root, task.autonomy!.plan!.success_condition!.path), "utf8"), article);
    } finally { await service.close(); await rm(root, { recursive: true, force: true }); }
  });
}
