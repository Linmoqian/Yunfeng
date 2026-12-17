// 仅在临时副本验证离线迁移、进程所有权与切换前后的原任务入口。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { start } from "../scripts/personal-server.mjs";

function oldTask(id: string) {
  return {
    schemaVersion: 1, id, sessionId: "session-" + id, source: "task", cwd: "/private/example",
    title: "不可外发的任务正文", status: "completed", phase: "done", currentAction: "已验收",
    activeToolNames: [], pendingApprovalIds: [], lastEventSeq: 0,
    createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:01Z",
  };
}

function copy(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "yf-migration-"));
  const data = join(root, "data");
  const servers: Array<Awaited<ReturnType<typeof start>>> = [];
  t.after(async () => {
    for (const server of servers) await server.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const save = (id: string, content = JSON.stringify(oldTask(id))) => {
    const directory = join(data, "tasks", id);
    mkdirSync(directory, { recursive: true });
    const path = join(directory, "state.json");
    writeFileSync(path, content);
    return path;
  };
  const open = async () => {
    const server = await start(root);
    servers.push(server);
    return server;
  };
  async function cli(action: string, digest?: string, target: string | null = data) {
    const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));
    const args = ["--import", import.meta.resolve("tsx"), entry, "--port", "0", "--runtime-migration", action];
    if (target !== null) args.push("--migration-dir", target);
    if (digest) args.push("--expect", digest);
    const child = spawn(process.execPath, args, {
      cwd: root, windowsHide: true,
      env: { ...process.env, YUNFENG_AGENT_DIR: join(root, "agent"), YUNFENG_DATA_DIR: data, YUNFENG_RUNTIME_HOME: root },
    });
    let output = "";
    child.stderr.resume();
    child.stdout.on("data", bytes => {
      output += String(bytes);
      if (output.includes("PI_SERVER_READY")) child.kill("SIGKILL");
    });
    const [code] = await once(child, "close", { signal: AbortSignal.timeout(40_000) }).finally(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    });
    assert.doesNotMatch(output, /PI_SERVER_READY|不可外发|private\/example/);
    return { code, result: JSON.parse(output.trim().split("\n").at(-1)!) };
  }
  return { root, data, save, open, cli };
}

test("离线预览要求显式目标副本且不监听，隔离坏记录并绑定可迁移内容", async t => {
  const fx = copy(t);
  const file = fx.save("old");
  fx.save("bad", "{");
  const before = readFileSync(file);
  const reply = await fx.cli("preview");
  assert.equal(reply.code, 0);
  assert.equal(reply.result.phase, "preview");
  assert.match(reply.result.digest, /^sha256:[a-f0-9]{64}$/);
  assert.deepEqual(reply.result.items, [
    { id: "bad", source: "json", status: "isolated", reason: "invalid_record" },
    { id: "old", source: "json", status: "ready" },
  ]);
  assert.deepEqual(readFileSync(file), before);
  const denied = await fx.cli("preview", undefined, null);
  assert.notEqual(denied.code, 0);
  assert.equal(denied.result.error, "explicit_copy_required");
});

test("备份只接受当前预览摘要并保留精确原件，不跟进过时的预览", async t => {
  const fx = copy(t);
  const raw = JSON.stringify({ ...oldTask("old"), lastEventSeq: 1 }, null, 2);
  const file = fx.save("old", raw);
  const eventFile = join(file, "..", "events.jsonl");
  const first = { id: "evt-1", taskId: "old", seq: 1, occurredAt: oldTask("old").createdAt, type: "task_updated", data: {} };
  const events = JSON.stringify(first) + "\n";
  writeFileSync(eventFile, events);
  const { digest } = (await fx.cli("preview")).result;
  const backup = await fx.cli("backup", digest);
  assert.equal(backup.code, 0);
  assert.equal(backup.result.phase, "backed_up");
  const folder = join(fx.data, "migration-backups", digest.slice(7), "tasks", "old");
  assert.equal(readFileSync(join(folder, "state.json"), "utf8"), raw);
  assert.equal(readFileSync(join(folder, "events.jsonl"), "utf8"), events);
  writeFileSync(eventFile, JSON.stringify({ ...first, data: { changed: true } }) + "\n");
  const stale = await fx.cli("backup", digest);
  assert.notEqual(stale.code, 0);
  assert.equal(stale.result.error, "source_changed");
  assert.equal(readFileSync(join(folder, "events.jsonl"), "utf8"), events);
});

// 仅按旧版公开格式生成科研夹具。断言从 CLI、原任务和事件接口获取。
function research(data: string) {
  const file = join(data, "research.sqlite");
  const db = new DatabaseSync(file);
  const state = { ...oldTask("study"), mode: "research", autonomy: {
    schemaVersion: 1, phase: "COMPLETED", goal: "保留历史", cycle: 1, maxCycles: 3, reason: "已验收",
    permissions: { commands: [], writeRoots: [] },
  } };
  try {
    db.exec("PRAGMA user_version=1; CREATE TABLE research_task(id TEXT PRIMARY KEY, checkpoint TEXT NOT NULL);");
    db.prepare("INSERT INTO research_task VALUES(?,?)").run(state.id, JSON.stringify(state));
  } finally { db.close(); }
  return file;
}

test("分阶段导入原身份与事件，比对通过前原入口仍以旧格式读取", async t => {
  const fx = copy(t);
  const old = fx.save("old", JSON.stringify({ ...oldTask("old"), lastEventSeq: 1 }));
  fx.save("future", JSON.stringify({ ...oldTask("future"), schemaVersion: 5 }));
  const log = { id: "historic", taskId: "old", seq: 1, occurredAt: oldTask("old").createdAt, type: "task_updated", data: {} };
  writeFileSync(join(old, "..", "events.jsonl"), JSON.stringify(log) + "\n");
  const study = research(fx.data);
  const original = readFileSync(study);
  const { digest } = (await fx.cli("preview")).result;
  const step = async (action: string, phase: string) => {
    const { result, code } = await fx.cli(action, digest);
    assert.equal(code, 0, result.error);
    assert.equal(result.phase, phase);
    assert.equal(result.digest, digest);
    return result;
  };
  await step("backup", "backed_up");
  assert.equal((await step("import", "imported")).count, 2);
  const server = await fx.open();
  assert.equal((await server.api("tasks/old")).task.runtime, undefined);
  assert.equal((await server.api("tasks/study")).task.runtime, undefined);
  await server.stop();
  assert.deepEqual(readFileSync(study), original);
  const comparison = await step("compare", "compared");
  assert.equal(comparison.count, 2);
  assert.equal(comparison.events, 1);
  const switched = await step("switch", "switched");
  assert.equal(switched.count, 2);
  const online = await fx.open();
  const migrated = (await online.api("tasks/old")).task;
  assert.equal(migrated.id, "old");
  assert.equal(migrated.sessionId, "session-old");
  assert.equal(migrated.runtime.business, "development");
  assert.equal(migrated.runtime.version, 1);
  assert.equal(migrated.lastEventSeq, 2);
  const project = (await online.api("tasks/study")).task;
  assert.equal(project.runtime.business, "research");
  assert.equal(project.autonomy.goal, "保留历史");
  const { items } = await online.api("runtime/migration");
  assert.deepEqual(items.map((item: { reason: string }) => item.reason), ["superseded", "unsupported_version", "superseded"]);
  const events = await history(online.url, 2);
  assert.deepEqual(events[0], log);
  assert.equal(events[1].type, "runtime_checkpoint");
  assert.equal(events[1].data.runId, migrated.runtime.runId);
  await online.stop();
  const rollback = await step("rollback", "rolled_back");
  assert.equal(rollback.count, 2);
  const restored = await fx.open();
  assert.equal((await restored.api("tasks/old")).task.runtime, undefined);
  assert.equal((await restored.api("tasks/study")).task.runtime, undefined);
  assert.deepEqual(await history(restored.url, 1), [log]);
  assert.deepEqual(readFileSync(study), original);
});

async function history(url: string, seq: number) {
  const response = await fetch(url + "/api/tasks/old/events?afterSeq=0", { signal: AbortSignal.timeout(8000) });
  assert.equal(response.status, 200);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let body = "";
  try {
    while (!body.includes("id: " + seq + "\n") || !body.endsWith("\n\n")) {
      const chunk = await reader.read();
      if (chunk.done) break;
      body += chunk.value;
    }
    return body.split("\n").filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6))).filter(e => e.seq > 0);
  } finally { await reader.cancel(); }
}

async function damagedGroup(t: TestContext, proof?: string) {
  const fx = copy(t);
  fx.save("old");
  const file = join(fx.data, "runtime.sqlite");
  const digest = "sha256:" + "a".repeat(64);
  // 构造意外中断的旧制品。判断依据仅为离线入口返回的拒绝原因和原件。
  const db = new DatabaseSync(file);
  try {
    db.exec(`PRAGMA user_version=2;
      CREATE TABLE runtime_task(id TEXT PRIMARY KEY);
      CREATE TABLE runtime_migration(digest TEXT PRIMARY KEY, phase TEXT, expected_count INTEGER);
      CREATE TABLE runtime_migration_rows(digest TEXT, id TEXT, applied_hash TEXT);
      INSERT INTO runtime_task VALUES('first');`);
    db.prepare("INSERT INTO runtime_migration VALUES(?,'switched',2)").run(digest);
    db.prepare("INSERT INTO runtime_migration_rows VALUES(?,'first',?)").run(digest, digest);
    if (proof) db.exec("INSERT INTO runtime_task VALUES('lost')");
    db.prepare("INSERT INTO runtime_migration_rows VALUES(?,'lost',?)").run(digest, proof ?? null);
  } finally { db.close(); }
  const original = readFileSync(file);
  const reply = await fx.cli("preview");
  assert.notEqual(reply.code, 0);
  assert.equal(reply.result.error, "unsupported_version");
  assert.deepEqual(readFileSync(file), original);
}

test("部分切换的 v2 副本缺少任务或落地摘要时拒绝认领，保留原件", t => damagedGroup(t));
test("缺少整组有效凭据或摘要格式不合法时不能开启写入", t => damagedGroup(t, "sha256:" + "g".repeat(64)));

test("旧科研库存在未合并日志时拒绝迁移，不能只备份主文件", async t => {
  const fx = copy(t);
  fx.save("old");
  const file = research(fx.data);
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
    db.prepare("INSERT INTO research_task VALUES(?,?)").run("broken", "{");
    const before = readFileSync(file);
    const reply = await fx.cli("preview");
    assert.notEqual(reply.code, 0);
    assert.equal(reply.result.error, "source_open");
    assert.deepEqual(readFileSync(file), before);
  } finally { db.close(); }
});

test("旧事件日志损坏、越界、重复身份或游标不符时只隔离所属任务", async t => {
  const fx = copy(t);
  fx.save("safe");
  const row = { id: "entry", seq: 1, occurredAt: oldTask("safe").createdAt, type: "task_updated", data: {} };
  function events(id: string, lines: string[], lastEventSeq = lines.length) {
    const file = fx.save(id, JSON.stringify({ ...oldTask(id), lastEventSeq }));
    writeFileSync(join(file, "..", "events.jsonl"), lines.join("\n") + "\n");
  }
  events("broken", ["{"]);
  events("gap", [JSON.stringify({ ...row, taskId: "gap", seq: 2 })]);
  events("foreign", [JSON.stringify({ ...row, taskId: "safe" })]);
  events("cursor", [JSON.stringify({ ...row, taskId: "cursor" })], 9);
  events("reserved", [JSON.stringify({ ...row, taskId: "reserved", type: "runtime_checkpoint" })]);
  events("duplicate", [1, 2].map(seq => JSON.stringify({ ...row, taskId: "duplicate", seq })));
  const { code, result } = await fx.cli("preview");
  assert.equal(code, 0);
  assert.equal(result.items.length, 7);
  for (const entry of result.items) {
    if (entry.id === "safe") assert.equal(entry.status, "ready");
    else assert.equal(entry.reason, "invalid_events", entry.id);
  }
});

test("在途任务、旧授权与仍可触发的工作流须先复核，允许导入暂停任务", async t => {
  const fx = copy(t);
  fx.save("active", JSON.stringify({ ...oldTask("active"), status: "running" }));
  fx.save("pending", JSON.stringify({ ...oldTask("pending"), pendingApprovalIds: ["prior"] }));
  fx.save("timer", JSON.stringify({ ...oldTask("timer"), status: "waiting_input", workflow: {
    version: 1, armed: true, cursor: 0, results: [], required: ["send"], trigger: { kind: "manual" },
    steps: [{ id: "send", action: "notify", message: "未经复核" }],
  } }));
  fx.save("paused", JSON.stringify({ ...oldTask("paused"), status: "waiting_input", mode: "research", autonomy: {
    schemaVersion: 1, phase: "PAUSED", goal: "暂停待复核", cycle: 0, permissions: { commands: [], writeRoots: [] },
  } }));
  const { result } = await fx.cli("preview");
  assert.deepEqual(result.items.map((row: { id: string; reason?: string }) => [row.id, row.reason]), [
    ["active", "needs_review"], ["paused", undefined], ["pending", "needs_review"], ["timer", "needs_review"],
  ]);
});

test("回退须整组核对，写者占用或切换后的任务已变化时不能覆盖新数据", async t => {
  const fx = copy(t);
  fx.save("a");
  fx.save("b");
  const { digest } = (await fx.cli("preview")).result;
  for (const action of ["backup", "import"]) assert.equal((await fx.cli(action, digest)).code, 0);
  const early = await fx.cli("switch", digest);
  assert.equal(early.result.error, "invalid_phase");
  assert.equal((await fx.cli("compare", digest)).code, 0);
  const copyFile = join(fx.data, "migration-backups", digest.slice(7), "tasks", "a", "state.json");
  const bytes = readFileSync(copyFile);
  writeFileSync(copyFile, "{}");
  const changed = await fx.cli("switch", digest);
  assert.equal(changed.result.error, "backup_invalid");
  writeFileSync(copyFile, bytes);
  assert.equal((await fx.cli("switch", digest)).code, 0);
  const owner = await fx.open();
  assert.equal((await fx.cli("rollback", digest)).result.error, "directory_owned");
  const original = (await owner.api("tasks/a")).task.runtime;
  await owner.api("tasks/b", { name: "切换后的更新" }, "PATCH");
  await owner.stop();
  const blocked = await fx.cli("rollback", digest);
  assert.equal(blocked.result.error, "rollback_conflict");
  assert.notEqual(blocked.code, 0);
  const after = await fx.open();
  assert.deepEqual((await after.api("tasks/a")).task.runtime, original);
  assert.equal((await after.api("tasks/b")).task.title, "切换后的更新");
});
