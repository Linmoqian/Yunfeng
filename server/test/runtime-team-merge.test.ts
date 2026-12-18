// 仅在隔离项目内验证明确授权的文件合并，使用用户服务和成员 SDK 双方签名。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, renameSync, symlinkSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { userServiceProof } from "../../team-service/sdk/user-service.mjs";
import { connectMember, HumanMember } from "../../team-service/sdk/src/index.ts";
import { taskNode } from "../../team-service/sdk/tests/task-node.ts";
import { serviceLab } from "./runtime-service-lab.js";
import { teamLab } from "./runtime-team-lab.js";
import { start } from "../scripts/personal-server.mjs";

const original = "原基线\n";
const result = "重测结果\n";
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const target = { path: "private-target.txt", baseSha256: sha256(original), resultSha256: sha256(result) };

test("常规 Server 不接受未签名的原件写授权", async t => {
  const f = await teamLab(t);
  const file = join(f.cwd, target.path);
  writeFileSync(file, original);
  const assignment = { assignmentId: "grant", memberId: f.worker.id, nodeId: f.node.nodeId, target };
  await assert.rejects(f.api("tasks", { cwd: f.cwd, message: "核验", assignment }), /403.*service_auth_required/);
  assert.equal(readFileSync(file, "utf8"), original);
  assert.equal((await f.api("tasks")).total, 0);
});

async function signedLab(t: TestContext) {
  const node = await taskNode(t);
  const before = process.env.YUNFENG_TEAM_NODE_URL;
  process.env.YUNFENG_TEAM_NODE_URL = node.address;
  const lab = serviceLab(t);
  if (before === undefined) delete process.env.YUNFENG_TEAM_NODE_URL;
  else process.env.YUNFENG_TEAM_NODE_URL = before;
  const cwd = join(lab.root, "project");
  mkdirSync(cwd);
  const file = join(cwd, target.path);
  writeFileSync(file, original);
  const proof = userServiceProof(lab.data);
  async function member(name: string, parent?: string) {
    const { id, profile } = await node.register(name, parent ? "contributor" : "editor", parent);
    const { token } = await node.admin({ action: "grant", id });
    const disable = () => node.admin({ action: "member", member: { id, profile: { ...profile, enabled: false } } });
    const plain = new HumanMember(id, connectMember(node.address, token));
    return { id, disable, plain, client: new HumanMember(id, connectMember(node.address, token, proof)) };
  }
  const owner = await member("主管"), worker = await member("执行者", owner.id), reviewer = await member("复核人", owner.id);
  let server = await lab.start();
  async function terminate() {
    const closed = once(server.child, "exit");
    server.child.kill("SIGKILL");
    await closed;
  }
  async function interrupt() {
    await terminate();
    server = await lab.start();
  }
  async function normal() {
    await terminate();
    process.env.YUNFENG_TEAM_NODE_URL = node.address;
    try { return await start(lab.root); }
    finally {
      if (before === undefined) delete process.env.YUNFENG_TEAM_NODE_URL;
      else process.env.YUNFENG_TEAM_NODE_URL = before;
    }
  }
  const assignment = { assignmentId: "merge", nodeId: node.nodeId, memberId: worker.id, target };
  async function local(path: string, input?: object, method = input ? "POST" : "GET") {
    const { clientKey } = JSON.parse(readFileSync(join(lab.data, "user-service.json"), "utf8"));
    const body = JSON.stringify(input);
    const stamp = Date.now(), nonce = randomBytes(16).toString("hex");
    const mac = createHmac("sha256", Buffer.from(clientKey, "hex")).update([stamp, nonce, method, path].join("\n"));
    if (body) mac.update("\n").update(body);
    const headers = { "Content-Type": "application/json", "X-Yunfeng-Service": [stamp, nonce, mac.digest("hex")].join(".") };
    const res = await fetch(server.url + path, { method, body, headers, signal: AbortSignal.timeout(5000), redirect: "error" });
    const data = await res.json();
    if (!res.ok) throw Error(res.status + " " + data.error.code);
    return data;
  }
  const register = (change: object = {}) =>
    local("/api/tasks", { cwd, assignment: { ...assignment, ...change }, message: "交付文件并独立复核" });
  return { cwd, file, register, local, get url() { return server.url; }, member, owner, worker, reviewer, interrupt, normal };
}

test("本机签名登记只允许原件基线和预期结果均明确的目标，重投不能替换授权", async t => {
  const f = await signedLab(t);
  const { task } = await f.register();
  assert.equal((await f.register()).task.id, task.id);
  await assert.rejects(f.register({ target: { ...target, resultSha256: sha256("不同结果") } }), /409.*assignment_conflict/);
  await assert.rejects(f.register({ assignmentId: "other", target: { ...target, baseSha256: sha256("不同原件") } }), /400.*invalid_assignment/);
  assert.equal(readFileSync(f.file, "utf8"), original);
});

type Merge = Awaited<ReturnType<typeof signedLab>>;
async function propose(f: Merge) {
  const { task } = await f.register();
  const change = () => ({ taskId: task.id, requestId: crypto.randomUUID() });
  const offer = (extra: object = {}) => f.owner.client.teamTask(f.url, {
    action: "propose" as const, ...change(), cost: 1, purpose: "更新基线", requirement: "按摘要复核",
    reviewerId: f.reviewer.id, expiresAt: Date.now() + 60_000, materials: [{ name: "candidate.txt", text: result }],
    resource: { key: "report", mode: "write", isolated: true }, ...extra,
  });
  return { offer, change };
}

test("原件授权要求独立复核人和获准副本，团队请求不能指定或获得本机目标路径", async t => {
  const f = await signedLab(t);
  const job = await propose(f);
  await assert.rejects(job.offer({ reviewerId: undefined }), /team_forbidden/);
  await assert.rejects(job.offer({ materials: [{ name: "candidate.txt", text: "换掉待合并结果" }] }), /team_forbidden/);
  await assert.rejects(job.offer({ resource: { key: "x", mode: "read" } }), /team_forbidden/);
  await assert.rejects(job.offer({ target: { ...target, path: "other.txt" } }), /team_forbidden/);
  const response = await job.offer();
  assert.equal(JSON.stringify(response).includes(target.path), false);
  assert.equal(JSON.stringify(response).includes(target.baseSha256), false);
  assert.equal(readFileSync(f.file, "utf8"), original);
});

async function approved(f: Merge) {
  const job = await propose(f);
  await job.offer();
  const claimed = await f.worker.client.teamTask(f.url, { action: "accept", ...job.change() });
  const { id: executionId, generation } = claimed.assignment.execution!;
  const step = () => ({ ...job.change(), executionId, generation });
  const executed = await f.worker.client.teamTask(f.url, { action: "execute", ...step() });
  assert.equal(executed.assignment.execution?.result?.files[0].sha256, target.resultSha256);
  await f.worker.client.teamTask(f.url, { action: "deliver", ...step() });
  const request = { action: "receive" as const, ...step() };
  const receive = () => f.owner.client.teamTask(f.url, request);
  await assert.rejects(receive(), /team_conflict/);
  await f.reviewer.client.teamTask(f.url, { action: "review", ...step(), decision: "approve", evidence: "确认回执" });
  assert.equal(readFileSync(f.file, "utf8"), original);
  return { receive, request, step };
}

test("隔离副本经独立复核和明确接收才合并，重复回执不会重写文件", async t => {
  const f = await signedLab(t);
  const job = await approved(f);
  const done = await job.receive();
  assert.equal(readFileSync(f.file, "utf8"), result);
  assert.equal(done.assignment.status, "completed");
  assert.equal(done.receipt.mergedSha256, target.resultSha256);
  assert.equal(JSON.stringify(done).includes(target.path), false);
  writeFileSync(f.file, "接收后用户继续编辑");
  const replay = await job.receive();
  assert.equal(replay.duplicate, true);
  assert.equal(replay.receipt.id, done.receipt.id);
  assert.equal(readFileSync(f.file, "utf8"), "接收后用户继续编辑");
});

test("复核后用户修改原件则保留双方内容与批准记录，隔离副本不长期占用写锁", async t => {
  const f = await signedLab(t);
  const job = await approved(f);
  writeFileSync(f.file, "原件有更新\n");
  await assert.rejects(job.receive(), /team_merge_conflict/);
  assert.equal(readFileSync(f.file, "utf8"), "原件有更新\n");
  const { task } = await f.local("/api/tasks/" + job.request.taskId);
  assert.equal(task.assignment.status, "approved");
  assert.equal(task.assignment.execution.result.files[0].sha256, target.resultSha256);
  const copy = await f.worker.client.teamTask(f.url, {
    action: "material", taskId: task.id, materialId: target.resultSha256 });
  assert.equal(copy.text, result);
  const { task: other } = await f.register({ assignmentId: "other", target: undefined });
  const change = () => ({ taskId: other.id, requestId: crypto.randomUUID() });
  await f.owner.client.teamTask(f.url, { action: "propose", ...change(), cost: 1, purpose: "复核", requirement: "查明变化",
    expiresAt: Date.now() + 60_000, resource: { key: "report", mode: "write" } });
  await f.worker.client.teamTask(f.url, { action: "accept", ...change() });
});

test("批准后复核人失权不能凭旧证据写原件，撤回委派后仍不能补写", async t => {
  const f = await signedLab(t);
  const job = await approved(f);
  await f.reviewer.disable();
  await assert.rejects(job.receive(), /team_forbidden/);
  await f.owner.client.teamTask(f.url, { action: "cancel", taskId: job.request.taskId, requestId: crypto.randomUUID(), reason: "撤回" });
  await assert.rejects(job.receive(), /team_forbidden|team_conflict/);
  assert.equal(readFileSync(f.file, "utf8"), original);
});

test("同名同摘要的替代文件不继承原授权", async t => {
  const f = await signedLab(t);
  const job = await approved(f);
  const other = join(f.cwd, "saved.txt");
  renameSync(f.file, other);
  writeFileSync(f.file, original);
  await assert.rejects(job.receive(), /team_merge_conflict/);
  assert.equal(readFileSync(f.file, "utf8"), original);
  assert.equal(readFileSync(other, "utf8"), original);
});

test("拒绝链接、跨目录路径、隐藏目录及越权目标类型", async t => {
  const f = await signedLab(t);
  const elsewhere = join(f.cwd, "..", "external");
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, target.path), original);
  symlinkSync(elsewhere, join(f.cwd, "foreign"), process.platform === "win32" ? "junction" : "dir");
  mkdirSync(join(f.cwd, ".private"));
  writeFileSync(join(f.cwd, ".private", target.path), original);
  writeFileSync(join(f.cwd, "run.js"), original);
  for (const path of ["foreign/" + target.path, "../external/" + target.path, ".private/" + target.path, f.file, "run.js"]) {
    await assert.rejects(f.register({ target: { ...target, path } }), /invalid_assignment/);
  }
  linkSync(f.file, join(elsewhere, "alias.txt"));
  await assert.rejects(f.register(), /invalid_assignment/);
  assert.equal(readFileSync(f.file, "utf8"), original);
  assert.equal((await f.local("/api/tasks")).total, 0);
});

test("原件切换期间硬中断后按同一接收请求恢复，原件与已确认回执一致", async t => {
  const f = await signedLab(t);
  const job = await approved(f);
  const interrupted = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { observer.close(); reject(Error("未收到文件变更")); }, 15_000);
    const observer = watch(f.cwd, (_event, item) => {
      if (item !== target.path) return;
      observer.close();
      clearTimeout(timer);
      void f.interrupt().then(resolve, reject);
    });
  });
  await Promise.all([interrupted, job.receive().catch(() => undefined)]);
  await assert.rejects(f.owner.client.teamTask(f.url, { ...job.request, requestId: crypto.randomUUID() }), /team_conflict/);
  await assert.rejects(f.owner.client.teamTask(f.url, { taskId: job.request.taskId, requestId: crypto.randomUUID(),
    action: "cancel", reason: "跳过未知的合并" }), /team_conflict|team_merge_unconfirmed/);
  const restored = await job.receive();
  assert.equal(restored.receipt.requestId, job.request.requestId);
  assert.equal(restored.receipt.mergedSha256, target.resultSha256);
  assert.equal(readFileSync(f.file, "utf8"), result);
  const { task } = await f.local("/api/tasks/" + job.request.taskId);
  assert.equal(task.assignment.status, "completed");
  assert.equal(task.assignment.receipts.filter((r: { action: string }) => r.action === "receive").length, 1);
});

test("同目录切回普通服务后，带空白的任务标识不能绕过原件写授权", async t => {
  const f = await signedLab(t);
  const { request } = await approved(f);
  const plain = await f.normal();
  try {
    await assert.rejects(f.owner.plain.teamTask(plain.url, request), /service_auth_required/);
    await assert.rejects(f.owner.plain.teamTask(plain.url, { ...request, taskId: " " + request.taskId + " " }),
      /service_auth_required|team_identity_required|team_invalid_action/);
    assert.equal(readFileSync(f.file, "utf8"), original);
  } finally {
    await plain.stop();
  }
});

test("公共任务响应保留派工进展，不暴露原件路径、身份及摘要", async t => {
  const f = await signedLab(t);
  const { task } = await f.register();
  const job = await approved(f);
  await job.receive();
  const path = "/api/tasks/" + task.id;
  const list = await f.local("/api/tasks");
  const detail = await f.local(path);
  const patched = await f.local(path, { name: "已签收" }, "PATCH");
  assert.equal(task.assignment.status, "pending");
  for (const view of [list.tasks[0], detail.task, patched.task]) {
    assert.equal(view.assignment.status, "completed");
    assert.equal(view.assignment.execution.ownerId, f.worker.id);
    assert.equal(view.assignment.receipts.at(-1).action, "receive");
  }
  for (const view of [task, list, detail, patched]) {
    const encoded = JSON.stringify(view);
    assert.equal(encoded.includes('"target"'), false);
    assert.equal(encoded.includes(target.path), false);
    assert.equal(encoded.includes(target.baseSha256), false);
  }
});
