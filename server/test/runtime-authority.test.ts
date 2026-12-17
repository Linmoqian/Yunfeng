// 通过隔离服务和真实 HTTP 模型请求核对科研自治等级、数据用途及审批边界。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

test("本机读取和处理许可不能替工程师同意模型外发", async t => {
  const authority = { level: "L5", uses: ["read", "process", "persist"] };
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), { authority },
    cwd => writeFileSync(join(cwd, "README.md"), "private-project-evidence"));
  await until(async () => ["PAUSED", "WAITING", "FAILED"].includes((await flow.read()).autonomy.phase));
  const state = (await flow.read()).autonomy;
  assert.deepEqual(flow.calls, []);
  assert.equal(state.phase, "PAUSED");
  assert.match(state.reason, /模型外发.*本机/);
  assert.equal(state.authority.level, "L5");
  assert.equal(state.modelActivities?.length ?? 0, 0);
});

test("本机观察分别需要读取、处理和保存检查点许可，缺项时不采集数据", async t => {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }));
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const fields = { read: "读取", process: "本地处理", persist: "持久化" };
  for (const [missing, expected] of Object.entries(fields)) {
    const uses = ["read", "process", "persist", "model"].filter(use => use !== missing);
    await assert.rejects(flow.api("tasks", {
      mode: "research", cwd: flow.cwd, message: "不要采集本机数据",
      model: flow.task.model, authority: { level: "L4", uses },
    }), new RegExp("400 .*" + expected + ".*副本"));
  }
  assert.deepEqual(flow.calls, ["decide"]);
});

const uses = ["read", "process", "persist", "model", "share", "publish", "export"];

test("L0 仅观察项目，具备模型权限也不调用模型", async t => {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), { authority: { level: "L0", uses } });
  await until(async () => ["PAUSED", "WAITING"].includes((await flow.read()).autonomy.phase));
  const state = (await flow.read()).autonomy;
  assert.deepEqual(flow.calls, []);
  assert.equal(state.phase, "WAITING");
  assert.match(state.reason, /L0.*观察/);
  assert.equal(state.cycle, 0);
});
const file = ".lin/experiments/note.txt";
const write = (path = file, content = "approved") => ({ action: "write_file", path, content });
const reflect = { summary: "已完成核对", knowledge_update: [], next_question: "" };

function planned(t: TestContext, level: string, steps: object[], allowed = uses, prepare?: (cwd: string) => void) {
  const plan = { decision: "act", reason: "核对记录", steps, success_condition: { kind: "file_exists", path: file } };
  return lab(t, phase => phase === "decide" ? selection : phase === "plan" ? plan : reflect,
    { authority: { level, uses: allowed } }, prepare);
}

test("L1 保存建议，不执行原清单允许的写入", async t => {
  const flow = await planned(t, "L1", [write()]);
  await until(async () => ["PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  const state = (await flow.read()).autonomy;
  assert.equal(existsSync(join(flow.cwd, file)), false);
  assert.equal(state.phase, "PAUSED");
  assert.equal(state.plan.steps[0].path, file);
  assert.equal(state.approvalId, undefined);
  assert.match(state.reason, /L1.*建议/);
  assert.deepEqual(flow.calls, ["decide", "plan"]);
});

type Flow = Awaited<ReturnType<typeof lab>>;

async function pending(flow: Flow) {
  await until(async () => {
    const state = (await flow.read()).autonomy;
    return !!state.approvalId || ["PAUSED", "FAILED"].includes(state.phase);
  });
  const state = (await flow.read()).autonomy;
  assert.ok(state.approvalId, state.reason);
  return state;
}

test("L2 逐次审批既有清单内的实验写入，同一个请求只能成功一次", async t => {
  const flow = await planned(t, "L2", [write()]);
  const state = await pending(flow);
  assert.equal(existsSync(join(flow.cwd, file)), false);
  const target = flow.path + "/interventions/" + state.approvalId;
  const { task: other } = await flow.api("tasks", {
    mode: "research", cwd: flow.cwd, message: "核对另一任务", model: flow.task.model, authority: { level: "L2", uses },
  });
  const otherTask = async () => (await flow.api("tasks/" + other.id)).task;
  await until(async () => !!(await otherTask()).autonomy.approvalId);
  const otherRequest = (await otherTask()).autonomy.approvalId;
  await assert.rejects(flow.api("tasks/" + other.id + "/interventions/" + state.approvalId, { decision: "approve" }),
    /404 .*intervention_not_found/);
  await assert.rejects(flow.api(target, { decision: "approve", trust: grant(state.approvalScope.digest) }),
    /409 .*invalid_approval/);
  assert.equal((await otherTask()).autonomy.approvalId, otherRequest);
  const results = await Promise.allSettled([flow.api(target, { decision: "approve" }), flow.api(target, { decision: "approve" })]);
  assert.equal(results.filter(item => item.status === "fulfilled").length, 1);
  await until(async () => !!(await flow.read()).autonomy.lastResult);
  assert.equal(readFileSync(join(flow.cwd, file), "utf8"), "approved");
  const after = (await flow.read()).autonomy;
  assert.equal(after.authorizedPlan, undefined);
  assert.equal(after.jobActivities.filter((row: {kind: string}) => row.kind === "file").length, 1);
});

test("未列入观察的文件内容被替换，原批准无法覆盖后来内容且不预留作业", async t => {
  const target = "report.md";
  const flow = await planned(t, "L3", [write(target)], uses, cwd => writeFileSync(join(cwd, target), "before"));
  const { approvalId } = await pending(flow);
  writeFileSync(join(flow.cwd, target), "another-contributor");
  await flow.api(flow.path + "/interventions/" + approvalId, { decision: "approve" });
  await until(async () => ["PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  const state = (await flow.read()).autonomy;
  assert.equal(readFileSync(join(flow.cwd, target), "utf8"), "another-contributor");
  assert.equal(state.phase, "PAUSED");
  assert.match(state.reason, /对象.*变化.*重新/);
  assert.equal(state.decision.budget.spent, 0);
  assert.equal(state.jobActivities, undefined);
  assert.equal(state.authorizedPlan, undefined);
});

test("L5 清单内精确命令仍需单独确认，绑定实际脚本内容", async t => {
  const command = { program: process.execPath, args: ["measure.cjs"] };
  const plan = {
    decision: "act", reason: "仅作读取", steps: [{ action: "run_command", ...command }],
    success_condition: { kind: "file_exists", path: "result.json" },
  };
  const flow = await lab(t, phase => phase === "decide" ? selection : phase === "plan" ? plan : reflect,
    { authority: { level: "L5", uses }, permissions: { commands: [command] } },
    cwd => writeFileSync(join(cwd, "measure.cjs"), "console.log('first')"));
  const { approvalId, approvalScope } = await pending(flow);
  assert.equal(approvalScope.risk, "R3");
  assert.equal(approvalScope.batchKey, undefined);
  await assert.rejects(flow.api(flow.path + "/interventions/" + approvalId,
    { decision: "approve", trust: grant(approvalScope.digest) }), /409 .*invalid_approval/);
  assert.equal(approvalScope.objects[0].path, "measure.cjs");
  assert.match(approvalScope.objects[0].content, /^sha256:[a-f0-9]{64}$/);
  const requests = await flow.api(flow.path + "/interventions");
  assert.match(requests.interventions[0].impact, /R3.*单次/);
  assert.ok(requests.interventions[0].message.includes(approvalScope.digest));
  writeFileSync(join(flow.cwd, "measure.cjs"), "require('fs').writeFileSync('result.json','{}')");
  await flow.api(flow.path + "/interventions/" + approvalId, { decision: "approve" });
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  assert.equal(existsSync(join(flow.cwd, "result.json")), false);
  assert.equal((await flow.read()).autonomy.jobActivities, undefined);
});

test("R4 硬件清单独立申请，拒绝保留目标并给出无设备替代", async t => {
  const step = { action: "hardware", id: "synthetic-manifest", digest: "a".repeat(64) };
  const flow = await planned(t, "L5", [step]);
  const state = await pending(flow);
  assert.equal(state.approvalScope.risk, "R4");
  assert.equal(state.approvalScope.batchKey, undefined);
  const target = flow.path + "/interventions/" + state.approvalId;
  await flow.api(target, { decision: "reject" });
  const after = (await flow.read()).autonomy;
  assert.equal(after.phase, "PAUSED");
  assert.equal(after.goal, state.goal);
  assert.match(after.reason, /拒绝.*硬件.*synthetic-manifest.*模拟/);
  assert.equal(after.jobActivities, undefined);
  assert.equal(after.approvalId, undefined);
  assert.equal(after.authorizedPlan, undefined);
});

async function held(flow: Flow) {
  await until(async () => {
    const state = (await flow.read()).autonomy;
    return Boolean(state.approvalId) || ["PAUSED", "FAILED"].includes(state.phase);
  });
  const state = (await flow.read()).autonomy;
  assert.equal(state.approvalId, undefined);
  assert.equal(state.jobActivities, undefined);
  assert.equal(state.phase, "PAUSED");
  return state;
}

test("模型处理许可不会授予文献查询的对外共享", async t => {
  const search = { action: "read_horizon", domain: "literature", query: "synthetic", path: ".lin/experiments/lit.json" };
  const flow = await planned(t, "L4", [search], uses.filter(item => item !== "share"));
  const state = await held(flow);
  assert.match(state.reason, /共享.*本机/);
  assert.equal(existsSync(join(flow.cwd, search.path)), false);
});

test("导出许可独立于项目持久化，不能把报告写到非实验目录", async t => {
  const flow = await planned(t, "L4", [write("release.txt")], uses.filter(item => item !== "export"));
  const state = await held(flow);
  assert.match(state.reason, /导出.*实验目录/);
  assert.equal(existsSync(join(flow.cwd, "release.txt")), false);
});

test("发布许可缺失时不更新报告组件，本机读取权限仍保留", async t => {
  const source = "local.json";
  const step = { action: "update_component", component: "research", patch: { source, metrics: [{ label: "样本", key: "n" }] } };
  const flow = await planned(t, "L5", [step], uses.filter(item => item !== "publish"),
    cwd => writeFileSync(join(cwd, source), '{"n": 6}'));
  const state = await held(flow);
  assert.match(state.reason, /发布.*本机/);
  assert.equal(state.component, undefined);
  assert.equal(state.authority.uses.includes("read"), true);
});

function grant(digest: string, maxUses = 2) {
  return { digest, maxUses, expiresAt: new Date(Date.now() + 3600000).toISOString() };
}

test("拒绝错误摘要、过期和伪造主体的任务信任，不能降级成一次批准", async t => {
  const flow = await planned(t, "L3", [write("report.md")]);
  const { approvalId, approvalScope } = await pending(flow);
  const target = flow.path + "/interventions/" + approvalId;
  const request = grant(approvalScope.digest);
  assert.equal(approvalScope.risk, "R2");
  for (const trust of [
    grant("sha256:" + "0".repeat(64)), { ...request, maxUses: -1 }, { ...request, subject: "other" },
    { ...request, expiresAt: "2000-01-01T12:00:00.000Z" },
  ]) {
    await assert.rejects(flow.api(target, { decision: "approve", trust }), /409 .*invalid_approval/);
    assert.equal((await flow.read()).autonomy.approvalId, approvalId);
  }
  assert.equal(existsSync(join(flow.cwd, "report.md")), false);
});

async function accepted(t: TestContext) {
  const flow = await planned(t, "L3", [write("report.md")], uses, cwd => {
    writeFileSync(join(cwd, "report.md"), "approved");
    writeFileSync(join(cwd, "README.md"), "first sample");
  });
  const { approvalId, approvalScope } = await pending(flow);
  const trust = grant(approvalScope.digest);
  await flow.api(flow.path + "/interventions/" + approvalId, { decision: "approve", trust });
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  return { flow, trust, scope: approvalScope };
}

test("L3 任务信任的首个作业只消费一次，记录主体、用途、次数和失效时间", async t => {
  const { flow, trust, scope } = await accepted(t);
  const task = await flow.read();
  const saved = task.autonomy.authority.trust;
  assert.ok(saved);
  assert.equal(saved.subject, task.runtime.agentId);
  assert.equal(saved.taskId, task.id);
  assert.equal(saved.scope.digest, trust.digest);
  assert.equal(saved.scope.objects[0].path, "report.md");
  assert.equal(saved.scope.objects[0].content, scope.objects[0].content);
  assert.ok(saved.purposes.includes("export"));
  assert.equal(saved.expiresAt, trust.expiresAt);
  assert.equal(saved.maxUses, 2);
  assert.equal(saved.used, 1);
  assert.equal(saved.jobId, task.autonomy.lastResult.job_id);
});

async function again(flow: Flow) {
  const { runtime, autonomy } = await flow.read();
  const last = autonomy.lastResult.job_id;
  assert.equal(autonomy.cycle, autonomy.maxCycles);
  const { pending } = await flow.api("runtime/" + flow.path + "/budget", {
    action: "requestIncrease", field: "maxCycles", limit: autonomy.maxCycles + 1, expectedVersion: runtime.version,
  });
  await flow.api(flow.path + "/interventions/" + pending.requestId, { decision: "approve" });
  assert.deepEqual((await flow.read()).autonomy.authority.trust, autonomy.authority.trust);
  await flow.command("retry");
  await until(async () => {
    const state = (await flow.read()).autonomy;
    return !!state.approvalId || state.lastResult?.job_id !== last || ["PAUSED", "FAILED"].includes(state.phase);
  });
  return (await flow.read()).autonomy;
}

test("换进程后同任务同对象的剩余授权可延续，用量跨进程累加", async t => {
  const { flow } = await accepted(t);
  const original = (await flow.read()).autonomy.authority.trust;
  await flow.restart(() => writeFileSync(join(flow.cwd, "README.md"), "new sample"));
  const state = await again(flow);
  assert.equal(state.approvalId, undefined);
  assert.equal(state.authority.trust.id, original.id);
  assert.equal(state.authority.trust.used, 2, state.reason);
  assert.notEqual(state.authority.trust.jobId, original.jobId);
  assert.equal(state.jobActivities.filter((item: {kind: string}) => item.kind === "job").length, 2);
});

test("撤销任务信任后同一目标重新要求审批，旧撤销请求不能作用于新版本", async t => {
  const { flow } = await accepted(t);
  const task = await flow.read();
  const trust = task.autonomy.authority.trust;
  const request = { action: "revoke", taskId: task.id, trustId: trust.id, expectedVersion: task.runtime.version };
  const url = "runtime/authority";
  await assert.rejects(flow.api(url, { ...request, trustId: "other" }), /409 .*authority_conflict/);
  await assert.rejects(flow.api(url, { ...request, expectedVersion: 0 }), /409 .*authority_conflict/);
  const response = await flow.api(url, request);
  assert.ok(response.revokedAt);
  await assert.rejects(flow.api(url, request), /409 .*authority_conflict/);
  writeFileSync(join(flow.cwd, "README.md"), "unrelated change");
  const state = await again(flow);
  assert.ok(state.approvalId, state.reason);
  assert.equal(state.authority.trust.revokedAt, response.revokedAt);
  assert.equal(state.authority.trust.used, 1);
  assert.equal(state.approvalScope.digest, trust.scope.digest);
});

test("独立硬件授权不能与远程推送合并成整单确认", async t => {
  const flow = await planned(t, "L5", [
    { action: "hardware", id: "simulated-manifest", digest: "b".repeat(64) },
    { action: "run_command", program: "git", args: ["push", "origin", "example"] },
  ]);
  const state = await held(flow);
  assert.match(state.reason, /单独.*推送.*硬件/);
  assert.equal(state.decision.budget.spent, 0);
});

test("未获共享权时不能以普通命令绕过数据用途", async t => {
  const step = { action: "run_command", program: process.execPath, args: ["--version"] };
  const flow = await planned(t, "L5", [step], uses.filter(use => use !== "share"));
  const state = await held(flow);
  assert.match(state.reason, /命令.*共享.*只读/);
});

test("批量核对只合并相同主体、项目、用途和对象的低风险请求，单项回执仍独立", async t => {
  const flow = await planned(t, "L2", [write()]);
  const first = await pending(flow);
  const key = first.approvalScope.batchKey;
  assert.match(key ?? "", /^sha256:[0-9a-f]{64}$/);
  async function next(message: string) {
    const { task } = await flow.api("tasks", {
      mode: "research", cwd: flow.cwd, message, model: flow.task.model, authority: { level: "L2", uses },
    });
    const read = async () => (await flow.api("tasks/" + task.id)).task.autonomy;
    await until(async () => !!(await read()).approvalId);
    return read();
  }
  const same = await next(flow.task.autonomy.goal);
  const other = await next("另一项用途");
  assert.equal(same.approvalScope.batchKey, key);
  assert.notEqual(other.approvalScope.batchKey, key);
  assert.notEqual(same.approvalScope.digest, first.approvalScope.digest);
  assert.notEqual(same.approvalId, first.approvalId);
});
