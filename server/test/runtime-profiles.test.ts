// 从本机公开入口核对主体档案、项目作用域和任务的独立运行身份。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { start } from "../scripts/personal-server.mjs";

const root = mkdtempSync(join(tmpdir(), "yf-agents-"));
const registry = "runtime/agents";
let server: Awaited<ReturnType<typeof start>>;
before(async () => { server = await start(root); });
after(async () => {
  await server?.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

test("登记主体不创建执行实例，换进程后仍能按相同身份发现档案", async () => {
  const before = await server.api("tasks");
  const { agent } = await server.api(registry, { name: "实验复核", cwd: server.cwd });
  assert.match(agent.id, /^[a-f0-9-]{36}$/);
  assert.equal(agent.name, "实验复核");
  assert.equal(agent.version, 1);
  assert.equal(agent.activation, "on_demand");
  assert.ok(!JSON.stringify(agent).includes(root));
  const pid = server.pid;
  await server.crash();
  server = await start(root);
  assert.notEqual(server.pid, pid);
  const listed = await server.api(registry);
  assert.equal(listed.defaultAgentId, "local");
  assert.equal(listed.total, 1);
  assert.deepEqual(listed.agents, [agent]);
  assert.equal((await server.api("tasks")).total, before.total);
});

function workflow(cwd: string, agentId?: string) {
  return {
    cwd, agentId,
    workflow: {
      version: 1, trigger: { kind: "manual" }, required: ["note"],
      steps: [{ action: "notify", id: "note", message: "已就绪" }],
    },
  };
}

test("同一项目内按需复用主体，个人工作流与开发会话各有运行身份，旧调用保留 local", async () => {
  const cwd = server.cwd;
  const { agent } = await server.api(registry, { name: "流程复核", cwd });
  const { task: first } = await server.api("tasks", workflow(cwd, agent.id));
  assert.equal(first.runtime.agentId, agent.id);
  const { task: other } = await server.api("tasks", { cwd, agentId: agent.id, mode: "development" });
  assert.equal(other.runtime.agentId, agent.id);
  assert.notEqual(other.runtime.workflowId, first.runtime.workflowId);
  assert.notEqual(other.runtime.runId, first.runtime.runId);
  assert.notEqual(other.sessionId, first.sessionId);
  const { task: legacy } = await server.api("tasks", workflow(cwd));
  assert.equal(legacy.runtime.agentId, "local");
  const { task: saved } = await server.api("tasks/" + first.id);
  assert.equal(saved.runtime.agentId, agent.id);
});

test("创建前按真实目录核对主体，跨项目或伪造身份不会生成任务，原项目内可用", async () => {
  const { agent } = await server.api(registry, { name: "项目 A", cwd: server.cwd });
  const before = await server.api("tasks");
  await assert.rejects(server.api("tasks", workflow(join(root, "B"), agent.id)), /403.*agent_scope_denied/);
  await assert.rejects(server.api("tasks", workflow(server.cwd, "missing-agent")), /403.*agent_scope_denied/);
  await assert.rejects(server.api("tasks", { agentId: agent.id, mode: "development" }), /403.*agent_scope_denied/);
  const res = await fetch(server.url + "/api/tasks", {
    method: "POST", headers: { Origin: "https://foreign.invalid", "Content-Type": "application/json" },
    body: JSON.stringify(workflow(server.cwd, agent.id)), signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, 403);
  assert.equal((await server.api("tasks")).total, before.total);
  const { task } = await server.api("tasks", workflow(join(root, "B", "..", "A"), agent.id));
  assert.equal(task.runtime.agentId, agent.id);
});

test("自报角色、权限和唤醒策略均不能写入档案，任务不能附带其他成员的授权", async () => {
  const base = { name: "复核助手", cwd: server.cwd };
  const before = await server.api(registry);
  for (const injected of [{ id: "local" }, { role: "owner" }, { permissions: ["approve"] }, { activation: "always" }]) {
    await assert.rejects(server.api(registry, { ...base, ...injected }), /400.*invalid_profile/);
  }
  const res = await fetch(server.url + "/api/" + registry, {
    method: "POST", headers: { Origin: "https://foreign.invalid", "Content-Type": "application/json" },
    body: JSON.stringify(base), signal: AbortSignal.timeout(5000),
  });
  assert.equal(res.status, 403);
  assert.deepEqual(await server.api(registry), before);
  const { agent } = await server.api(registry, base);
  const tasks = await server.api("tasks");
  for (const injected of [{ role: "editor" }, { teamId: "team-2" }, { memberId: "m" }, { permissions: ["write"] }]) {
    await assert.rejects(server.api("tasks", { ...workflow(server.cwd, agent.id), ...injected }), /403.*agent_scope_denied/);
  }
  assert.equal((await server.api("tasks")).total, tasks.total);
});

test("声明能力和长期引用保留来源及版本，模型、设备和资源的当前可用性须另行核实", async () => {
  const declarations = ["model", "tool", "skill", "knowledge", "goal", "subscription", "budget", "device", "resource"]
    .map((kind, i) => ({ kind, ref: "private-ref-" + i, version: i + 1 }));
  const { agent } = await server.api(registry, { name: "分析助手", cwd: server.cwd, declarations });
  assert.equal(agent.source, "local_registration");
  assert.deepEqual(agent.declarations, declarations.map(row => ({ ...row, source: "declared" })));
  assert.deepEqual(agent.permissions, []);
  assert.deepEqual(agent.availability, declarations.filter(row => ["model", "device", "resource"].includes(row.kind))
    .map(({ kind, ref }) => ({ kind, ref, status: "unverified", reason: "runtime_check_required" })));
  const listed = await server.api(registry);
  assert.deepEqual(listed.agents.find(item => item.id === agent.id), agent);
  const { task } = await server.api("tasks", workflow(server.cwd, agent.id));
  assert.equal(task.runtime.agentId, agent.id);
  assert.doesNotMatch(JSON.stringify(task), /private-ref-|分析助手|运行时声明/);
});

test("同一主体可记录多个团队成员引用，未经团队核实不可带入任务或混合身份", async () => {
  const member = () => ({ teamId: randomUUID(), nodeId: randomUUID(), memberId: randomUUID() });
  const memberships = [member(), member()];
  const base = { name: "两个项目组的复核员", cwd: server.cwd };
  const { agent } = await server.api(registry, { ...base, memberships });
  assert.deepEqual(agent.memberships, memberships.map(row => ({
    ...row, version: 1, source: "declared", status: "unverified", reason: "team_proof_required",
  })));
  const grant = { ...memberships[0], role: "owner", permissions: ["edit"] };
  await assert.rejects(server.api(registry, { ...base, memberships: [grant] }), /400.*invalid_profile/);
  const mixed = { ...memberships[0], teamId: memberships[1].teamId };
  const before = await server.api("tasks");
  for (const membership of [...memberships, mixed]) {
    const input = { ...workflow(server.cwd, agent.id), membership };
    await assert.rejects(server.api("tasks", input), /403.*agent_scope_denied/);
  }
  const { memberId, nodeId } = memberships[0];
  const assignment = { memberId, nodeId, assignmentId: randomUUID() };
  await assert.rejects(server.api("tasks", {
    cwd: server.cwd, agentId: agent.id, assignment, message: "代替成员发起任务",
  }), /403.*agent_scope_denied/);
  assert.equal((await server.api("tasks")).total, before.total);
  const { task } = await server.api("tasks", workflow(server.cwd, agent.id));
  const payload = JSON.stringify(task);
  for (const identity of memberships) assert.ok(Object.values(identity).every(id => !payload.includes(id)));
});

test("越界档案和含敏感字段的引用均被拒绝，不因一次无效登记留下半条记录", async () => {
  const base = { name: "边界测试", cwd: server.cwd };
  const valid = { kind: "model", ref: "model1", version: 1 };
  const member = { teamId: randomUUID(), nodeId: randomUUID(), memberId: randomUUID() };
  const invalid = [
    { name: "forged\nrole" }, { name: "x".repeat(81) }, { cwd: ".." }, { declarations: [valid, valid] },
    { declarations: [{ ...valid, version: 0 }] }, { declarations: [{ ...valid, ref: "../secrets" }] },
    { declarations: [{ ...valid, token: "invalid" }] }, { declarations: [{ ...valid, kind: "permission" }] },
    { declarations: Array.from({ length: 65 }, (_, i) => ({ ...valid, ref: "m" + i })) },
    { memberships: [member, member] }, { memberships: [{ ...member, memberId: "invalid" }] },
    { memberships: [{ ...member, token: "invalid" }] },
  ];
  const before = await server.api(registry);
  for (const extra of invalid) {
    await assert.rejects(server.api(registry, { ...base, ...extra }), /400.*invalid_profile/);
  }
  assert.deepEqual(await server.api(registry), before);
});


test("按项目查找可用主体不泄露目录且不登记新主体", async () => {
  const { agent } = await server.api(registry, { name: "本项目", cwd: server.cwd });
  const { agent: other } = await server.api(registry, { name: "另一目录", cwd: root });
  const before = await server.api(registry);
  const lookup = { action: "available", cwd: server.cwd };
  const response = await server.api(registry, lookup);
  assert.equal(response.defaultAgentId, "local");
  assert.equal(response.total, response.agents.length);
  assert.ok(response.agents.some((a: { id: string }) => a.id === agent.id));
  assert.ok(!response.agents.some((a: { id: string }) => a.id === other.id));
  assert.doesNotMatch(JSON.stringify(response), /"project"|"cwd"/);
  await assert.rejects(server.api(registry, { ...lookup, name: "疑似登记" }), /400 .*invalid_profile/);
  await assert.rejects(server.api(registry, { ...lookup, cwd: "relative" }), /400 .*invalid_profile/);
  assert.deepEqual(await server.api(registry), before);
});
