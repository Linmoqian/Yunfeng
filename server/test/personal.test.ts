/* 通过记忆管理接口验证纠正与知识范围。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { memoryRoutes } from "../src/plugins/memory/routes.js";
import { MemoryService } from "../src/plugins/memory/service.js";
import { MemoryStore } from "../src/plugins/memory/store.js";
import type { Memory } from "../src/plugins/memory/types.js";

function fixture(t: import("node:test").TestContext) {
  const dataDir = mkdtempSync(join(tmpdir(), "yf-knowledge-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const open = () => memoryRoutes(new MemoryService(new MemoryStore({ dataDir })));
  const api = open();
  const ctx = (body: Record<string, unknown> = {}, id = "") => ({
    path: "/memory/" + id,
    method: id ? "PATCH" : "POST",
    query: new URLSearchParams(),
    body,
  });
  return { api, open, ctx };
}

test("纠正一条偏好后重启，只保留该条的最新内容与来源，保留同主题其他规则", (t) => {
  const { api, open, ctx } = fixture(t);
  const add = (content: string) =>
    (api.create(ctx({ kind: "preference", content, topics: ["报告"] })).body as { memory: Memory }).memory;
  const first = add("报告先列失败");
  add("报告使用中文");
  const result = api.confirm(ctx({ content: "报告先列跳过" }, first.id));
  assert.equal(result.status, 200);
  const { memories } = open().list(ctx()).body as { memories: Memory[] };
  assert.deepEqual(memories.map((m) => m.content).sort(), ["报告先列跳过", "报告使用中文"].sort());
  assert.equal(memories.find((m) => m.id === first.id)?.source, "user_explicit");
});

test("项目记忆缺少归属或范围拼写错误时，拒绝退化为全局", (t) => {
  const { api, ctx } = fixture(t);
  for (const scope of ["project", "other"]) {
    assert.equal(api.create(ctx({ kind: "preference", scope, content: "本项目规范" })).status, 400);
  }
});

test("模型建议仅进入候选区，未经确认不可当作偏好", (t) => {
  const { api, ctx } = fixture(t);
  const result = api.create(ctx({ kind: "preference", content: "偏好甲", candidate: true }));
  assert.equal((result.body as { memory: Memory }).memory.confidence, "candidate");
});

test("有效记忆按事项选用项目版本，项目不明时只能使用全局，过滤候选和无关事实", (t) => {
  const { api, ctx } = fixture(t);
  const rule = { kind: "preference", subject: "报告顺序" };
  api.create(ctx({ ...rule, content: "先列通过" }));
  api.create(ctx({ ...rule, content: "先列失败", scope: "project", projectKey: "A" }));
  api.create(ctx({ ...rule, content: "先列跳过", candidate: true }));
  api.create(ctx({ kind: "project_fact", topics: ["显微镜"], content: "放大十倍" }));
  const read = (project: string) => {
    const result = api.list({ ...ctx(), query: new URLSearchParams({ project, forPrompt: "整理报告" }) });
    return (result.body as { memories: Memory[] }).memories.map((m) => m.content);
  };
  assert.deepEqual(read("A"), ["先列失败"]);
  assert.deepEqual(read(""), ["先列通过"]);
  assert.deepEqual(read("B"), ["先列通过"]);
});

test("纠正项目事实后，原有检索主题仍能找到新值", (t) => {
  const { api, ctx, open } = fixture(t);
  const { memory } = api.create(
    ctx({ kind: "project_fact", content: "用版本一", topics: ["报告"], scope: "project", projectKey: "A" }),
  ).body as { memory: Memory };
  api.confirm(ctx({ content: "用版本二" }, memory.id));
  const result = open().list({ ...ctx(), query: new URLSearchParams({ project: "A", forPrompt: "生成报告" }) });
  assert.deepEqual(
    (result.body as { memories: Memory[] }).memories.map((m) => m.content),
    ["用版本二"],
  );
});

test("旧版按次数自动确认的记录先隔离，重新明确确认才允许使用", (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "yf-legacy-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const store = new MemoryStore({ dataDir });
  const record = new MemoryService(store).add({ kind: "preference", content: "历史默认排序" });
  store.update(record.id, (m) => {
    m.confidence = "confirmed";
    m.useCount = 5;
  });
  const api = memoryRoutes(new MemoryService(new MemoryStore({ dataDir })));
  const ctx = {
    path: "/memory/" + record.id,
    method: "PATCH",
    query: new URLSearchParams({ forPrompt: "报告" }),
    body: {},
  };
  assert.deepEqual(api.list(ctx).body, { memories: [] });
  api.confirm(ctx);
  assert.equal((api.list(ctx).body as { memories: Memory[] }).memories[0]?.id, record.id);
});

test("纠正或遗忘写盘失败后，下一次检索仍遵循已保存的版本", async (t) => {
  const { renameSync, mkdirSync } = await import("node:fs");
  const { memoriesPath } = await import("../src/plugins/memory/store.js");
  const dataDir = mkdtempSync(join(tmpdir(), "yf-rollback-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const api = memoryRoutes(new MemoryService(new MemoryStore({ dataDir })));
  const ctx = {
    path: "/memory",
    method: "POST",
    query: new URLSearchParams({ forPrompt: "报告" }),
    body: { kind: "preference", content: "先列通过" },
  };
  const { memory } = api.create(ctx).body as { memory: Memory };
  const file = memoriesPath(dataDir);
  renameSync(file, file + ".bak");
  mkdirSync(file);
  ctx.path += "/" + memory.id;
  const current = () => (api.list(ctx).body as { memories: Memory[] }).memories[0]?.content;
  assert.throws(() => api.confirm({ ...ctx, body: { content: "先列失败" } }));
  assert.equal(current(), "先列通过");
  assert.throws(() => api.forget(ctx));
  assert.equal(current(), "先列通过");
});
