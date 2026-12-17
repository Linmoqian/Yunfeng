// 从隔离 Server 的迁移预览与原任务接口核对旧数据隔离。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { start } from "../scripts/personal-server.mjs";

function sandbox(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "yf-legacy-"));
  let server: Awaited<ReturnType<typeof start>> | undefined;
  t.after(async () => {
    await server?.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const save = (id: string, text: string) => {
    const folder = join(root, "data", "tasks", id);
    mkdirSync(folder, { recursive: true });
    const path = join(folder, "state.json");
    writeFileSync(path, text);
    return path;
  };
  return { root, save, open: async () => (server = await start(root)) };
}

test("按记录隔离损坏和不支持的旧任务，其他任务仍从原接口可用", async t => {
  const fixture = sandbox(t);
  fixture.save("broken", "{");
  fixture.save("future", JSON.stringify({ ...oldTask("future"), schemaVersion: 2 }));
  fixture.save("misplaced", JSON.stringify(oldTask("different")));
  fixture.save("valid", JSON.stringify(oldTask("valid")));
  const server = await fixture.open();
  const { items } = await server.api("runtime/migration");
  assert.deepEqual(items, [
    { id: "broken", source: "json", status: "isolated", reason: "invalid_record" },
    { id: "future", source: "json", status: "isolated", reason: "unsupported_version" },
    { id: "misplaced", source: "json", status: "isolated", reason: "identity_mismatch" },
    { id: "valid", source: "json", status: "ready" },
  ]);
  assert.equal((await server.api("tasks/valid")).task.id, "valid");
  assert.deepEqual((await server.api("tasks")).tasks.map((task: { id: string }) => task.id), ["valid"]);
});

// 仅按旧版公开存储格式准备输入，不查询内部数据表作断言。
function legacyResearch(root: string, rows: [string, string][], nodes: [string, string][] = []) {
  const folder = join(root, "data");
  mkdirSync(folder, { recursive: true });
  const file = join(folder, "research.sqlite");
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA user_version=1;
      CREATE TABLE research_task(id TEXT PRIMARY KEY, checkpoint TEXT NOT NULL);
      CREATE TABLE research_node(task_id TEXT, id TEXT, parent TEXT, ordinal INTEGER, payload TEXT);`);
    for (const [id, value] of rows) db.prepare("INSERT INTO research_task VALUES(?,?)").run(id, value);
    for (const [id, value] of nodes) db.prepare("INSERT INTO research_node VALUES(?,'first','mission',1,?)").run(id, value);
  } finally { db.close(); }
  return file;
}

function researchTask(id: string) {
  return { ...oldTask(id), mode: "research", autonomy: {
    schemaVersion: 1, phase: "COMPLETED", goal: "旧目标", cycle: 1, maxCycles: 3, reason: "已验收",
    permissions: { commands: [], writeRoots: [] },
  } };
}

test("旧科研检查点按原身份逐条恢复，坏记录和同名 JSON 备份不覆盖科研库", async t => {
  const fixture = sandbox(t);
  const file = legacyResearch(fixture.root, [
    ["bad", "{"],
    ["original", JSON.stringify(researchTask("original"))],
  ]);
  const before = readFileSync(file);
  fixture.save("original", JSON.stringify({ ...oldTask("original"), title: "过期备份" }));
  const server = await fixture.open();
  const { items } = await server.api("runtime/migration");
  assert.deepEqual(items, [
    { id: "bad", source: "research", status: "isolated", reason: "invalid_record" },
    { id: "original", source: "research", status: "ready" },
    { id: "original", source: "json", status: "isolated", reason: "superseded" },
  ]);
  assert.equal((await server.api("tasks/original")).task.autonomy.phase, "COMPLETED");
  assert.equal((await server.api("tasks")).total, 1);
  assert.deepEqual(readFileSync(file), before);
});

test("恢复节点关系与历史验收，损坏的节点仅隔离所属科研任务", async t => {
  const fixture = sandbox(t);
  const state = (id: string) => {
    const task = researchTask(id);
    const decision = { mission: { id: "mission", objective: "旧目标" }, nodes: [], horizon: [],
      budget: { limit: 3, spent: 1 }, reason: "已完成" };
    return JSON.stringify({ ...task, autonomy: { ...task.autonomy, decision } });
  };
  const node = { objective: "基线", kind: "execute", attempts: 1, status: "succeeded",
    priority: 1, confidence: 1, cost: 1, expected_gain: 1 };
  legacyResearch(fixture.root, [["a", state("a")], ["b", state("b")]], [["a", JSON.stringify(node)], ["b", "{"]]);
  const server = await fixture.open();
  const { task } = await server.api("tasks/a");
  assert.deepEqual(task.autonomy.decision.nodes, [{ id: "first", parent: "mission", ...node }]);
  assert.equal((await server.api("tasks")).total, 1);
  const { items } = await server.api("runtime/migration");
  assert.deepEqual(items[1], { id: "b", source: "research", status: "isolated", reason: "invalid_record" });
});

test("过新科研库与可能过期的科研备份一并隔离，保留原始字节与普通任务", async t => {
  const fixture = sandbox(t);
  const file = legacyResearch(fixture.root, [["other", JSON.stringify(researchTask("other"))]]);
  const db = new DatabaseSync(file);
  try { db.exec("PRAGMA user_version=2"); } finally { db.close(); }
  const original = readFileSync(file);
  fixture.save("note", JSON.stringify(oldTask("note")));
  fixture.save("stale", JSON.stringify(researchTask("stale")));
  const server = await fixture.open();
  assert.deepEqual((await server.api("runtime/migration")).items, [
    { id: null, source: "research", status: "isolated", reason: "unsupported_version" },
    { id: "note", source: "json", status: "ready" },
    { id: "stale", source: "json", status: "isolated", reason: "source_blocked" },
  ]);
  assert.equal((await server.api("tasks")).total, 1);
  assert.equal((await server.api("tasks/note")).task.id, "note");
  assert.deepEqual(readFileSync(file), original);
});

test("拒绝伪造的新运行身份、派工信息和不安全 ID，不回显私有目录", async t => {
  const fixture = sandbox(t);
  fixture.save("agent", JSON.stringify({ ...oldTask("agent"), runtime: { schemaVersion: 1, agentId: "owner" } }));
  fixture.save("handoff", JSON.stringify({ ...oldTask("handoff"), assignment: { memberId: "manager" } }));
  fixture.save("private.name", JSON.stringify(oldTask("private.name")));
  const server = await fixture.open();
  assert.deepEqual((await server.api("runtime/migration")).items, [
    { id: "agent", source: "json", status: "isolated", reason: "reserved_identity" },
    { id: "handoff", source: "json", status: "isolated", reason: "reserved_identity" },
    { id: null, source: "json", status: "isolated", reason: "unsafe_id" },
  ]);
  assert.equal((await server.api("tasks")).total, 0);
});

test("损坏科研库禁止回退到不确定的科研副本，普通任务不受影响", async t => {
  const fixture = sandbox(t);
  fixture.save("note", JSON.stringify(oldTask("note")));
  fixture.save("stale", JSON.stringify(researchTask("stale")));
  const path = join(fixture.root, "data", "research.sqlite");
  writeFileSync(path, "non-database-data");
  const server = await fixture.open();
  assert.deepEqual((await server.api("runtime/migration")).items, [
    { id: null, source: "research", status: "isolated", reason: "unreadable_source" },
    { id: "note", source: "json", status: "ready" },
    { id: "stale", source: "json", status: "isolated", reason: "source_blocked" },
  ]);
  assert.equal((await server.api("tasks")).total, 1);
  assert.equal(readFileSync(path, "utf8"), "non-database-data");
});

test("不跟随越界来源的目录链接读取旧任务", async t => {
  const fixture = sandbox(t);
  fixture.save("valid", JSON.stringify(oldTask("valid")));
  const outside = join(fixture.root, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "state.json"), JSON.stringify(oldTask("linked")));
  symlinkSync(outside, join(fixture.root, "data", "tasks", "linked"), "junction");
  const server = await fixture.open();
  assert.deepEqual((await server.api("runtime/migration")).items, [
    { id: "linked", source: "json", status: "isolated", reason: "unsafe_source" },
    { id: "valid", source: "json", status: "ready" },
  ]);
  assert.equal((await server.api("tasks")).total, 1);
});

test("旧任务外层版本合法时也检查内嵌工作流和科研版本", async t => {
  const fixture = sandbox(t);
  const future = researchTask("future");
  future.autonomy.schemaVersion = 2;
  fixture.save("future", JSON.stringify(future));
  fixture.save("personal", JSON.stringify({ ...oldTask("personal"), workflow: { version: 2 } }));
  fixture.save("broken", JSON.stringify({ ...oldTask("broken"), workflow: { version: 1 } }));
  fixture.save("malformed", JSON.stringify({ ...oldTask("malformed"), mode: "research" }));
  const server = await fixture.open();
  assert.deepEqual((await server.api("runtime/migration")).items, [
    { id: "broken", source: "json", status: "isolated", reason: "invalid_record" },
    { id: "future", source: "json", status: "isolated", reason: "unsupported_version" },
    { id: "malformed", source: "json", status: "isolated", reason: "invalid_record" },
    { id: "personal", source: "json", status: "isolated", reason: "unsupported_version" },
  ]);
  assert.equal((await server.api("tasks")).total, 0);
});

test("数据库内未知行不阻断另一份独立的旧科研 JSON", async t => {
  const fixture = sandbox(t);
  legacyResearch(fixture.root, [["../foreign", JSON.stringify(researchTask("../foreign"))]]);
  const original = JSON.stringify(researchTask("separate"));
  const file = fixture.save("separate", original);
  const server = await fixture.open();
  assert.deepEqual((await server.api("runtime/migration")).items, [
    { id: null, source: "research", status: "isolated", reason: "unsafe_id" },
    { id: "separate", source: "json", status: "ready" },
  ]);
  assert.equal((await server.api("tasks/separate")).task.autonomy.phase, "COMPLETED");
  assert.equal(readFileSync(file, "utf8"), original);
});

test("新库已有任务的同 ID 旧副本不会再次进入可导入列表", async t => {
  const fixture = sandbox(t);
  const server = await fixture.open();
  const { task } = await server.api("tasks", { cwd: server.cwd, workflow: {
    version: 1, required: ["done"], steps: [{ id: "done", action: "notify", message: "已交付" }],
  } });
  fixture.save(task.id, JSON.stringify(oldTask(task.id)));
  const access = await server.api("runtime/migration");
  assert.deepEqual(access.items, [{ id: task.id, source: "json", status: "isolated", reason: "superseded" }]);
  assert.equal((await server.api("tasks/" + task.id)).task.runtime.workflowId, task.runtime.workflowId);
});

function oldTask(id: string) {
  return {
    schemaVersion: 1, id, sessionId: "session-" + id, source: "task", cwd: "/private/example",
    title: "不可出现在预览中的正文", status: "completed", phase: "done", currentAction: "",
    lastEventSeq: 0, pendingApprovalIds: [], activeToolNames: [],
    createdAt: "2026-10-16T00:00:00Z", updatedAt: "2026-10-16T00:00:00Z",
  };
}

test("只读预览列出旧 JSON 任务，保留原身份且不披露材料", async t => {
  const fixture = sandbox(t);
  const text = JSON.stringify(oldTask("legacy-one"), null, 2);
  const path = fixture.save("legacy-one", text);
  const server = await fixture.open();
  const expected = { version: 1, items: [{ id: "legacy-one", source: "json", status: "ready" }] };
  assert.deepEqual(await server.api("runtime/migration"), expected);
  const denied = await fetch(server.url + "/api/runtime/migration", { headers: { Origin: "https://external.invalid" } });
  assert.equal(denied.status, 403);
  assert.doesNotMatch(await denied.text(), /legacy-one/);
  assert.deepEqual(await server.api("runtime/migration"), expected);
  assert.equal((await server.api("tasks/legacy-one")).task.sessionId, "session-legacy-one");
  assert.equal(readFileSync(path, "utf8"), text);
});
