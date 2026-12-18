// 通过独立 Server、实际 Pi 请求与进程重启验证技能版本和授权。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

const waiting = { ...wait, candidates: [] };
const method = "保留原始样本并核对来源";
const options = { skills: ["evidence"], maxCycles: 3 };

function install(cwd: string, body = method, root = ".agents") {
  const folder = join(cwd, root, "skills/evidence");
  mkdirSync(folder, { recursive: true });
  const content = ["---", "name: evidence", "description: 核验证据", "---", body].join("\n");
  writeFileSync(join(folder, "SKILL.md"), content);
  return content;
}

test("显式选择技能后固定来源和版本，同名替换在重启恢复时暂停", async t => {
  let source = "";
  const flow = await lab(t, () => waiting, options, cwd => { source = install(cwd); });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const pin = (await flow.read()).autonomy.skillPins?.[0];
  assert.equal(pin?.source, "workspace");
  assert.equal(pin.name, "evidence");
  assert.equal(pin.permission, "method");
  assert.equal(pin.digest, "sha256:" + createHash("sha256").update(source).digest("hex"));
  assert.match(pin.summaryDigest, /^sha256:[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(pin).includes(method));
  await flow.restart(() => install(flow.cwd, "未复核的新方法"));
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const state = (await flow.read()).autonomy;
  assert.match(state.reason, /技能.*版本/);
  assert.deepEqual(state.skillPins, [pin]);
  assert.deepEqual(flow.calls, ["decide"]);
});

test("新增同名高优先级文件不改变规划提示，原来源丢失也不认领替代品", async t => {
  let root = "", sent = "";
  const flow = await lab(t, (phase, _, messages) => {
    if (phase === "decide") {
      install(root, "未选中的项目方法", ".lin");
      return selection;
    }
    sent = JSON.stringify(messages);
    return wait;
  }, options, cwd => { root = cwd; install(cwd); });
  await until(async () => ["WAITING", "PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  assert.ok(sent.includes(method), "规划应使用任务首次选择的工作区版本");
  assert.ok(!sent.includes("未选中的项目方法"));
  await flow.command("abort");
  install(root, method, ".lin");
  unlinkSync(join(root, ".agents/skills/evidence/SKILL.md"));
  await flow.command("retry");
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  assert.match((await flow.read()).autonomy.reason, /技能.*版本/);
  assert.deepEqual(flow.calls, ["decide", "plan"]);
});

test("模型纠正前再次核实技能版本，不能沿用被替换的方法发第二次请求", async t => {
  let root = "", calls = 0;
  const flow = await lab(t, () => {
    if (++calls > 1) return waiting;
    install(root, "未审批修改");
    return { decision: "bad" };
  }, options, cwd => { root = cwd; install(root); });
  await until(async () => ["WAITING", "PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  assert.deepEqual(flow.calls, ["decide"]);
  const state = (await flow.read()).autonomy;
  assert.equal(state.phase, "PAUSED");
  assert.match(state.reason, /技能.*版本/);
  assert.equal(state.modelActivities.length, 1);
});

type Flow = Awaited<ReturnType<typeof lab>>;

function manage(flow: Flow, action: string, fields: object = {}) {
  return flow.api("runtime/skills", { action, taskId: flow.task.id, name: "evidence", ...fields });
}

test("撤权中断在途推理，重启与继续都不能再次使用原版本", async t => {
  const flow = await lab(t, () => undefined, options, cwd => { install(cwd); });
  await until(() => flow.calls.length === 1);
  const { source, digest } = (await flow.read()).autonomy.skillPins[0];
  const result = await manage(flow, "revoke", { expectedVersion: 0, source, digest });
  assert.equal(result.version, 1);
  const state = (await flow.read()).autonomy;
  assert.equal(state.phase, "PAUSED");
  assert.match(state.reason, /撤权/);
  assert.equal(state.modelActivities[0].status, "unknown");
  await flow.restart();
  await flow.command("retry");
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  assert.match((await flow.read()).autonomy.reason, /撤权/);
  assert.deepEqual(flow.calls, ["decide"]);
});

test("显式绑定新版本需处于暂停且来源、两份摘要、任务版本一致", async t => {
  const prompts: string[] = [];
  const flow = await lab(t, (_, __, messages) => {
    prompts.push(JSON.stringify(messages));
    return waiting;
  }, options, cwd => { install(cwd); });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  install(flow.cwd, "复核后的第二版方法");
  const inspection = await manage(flow, "inspect");
  assert.notEqual(inspection.pin.digest, inspection.candidate.digest);
  const { source, digest, summaryDigest } = inspection.candidate;
  const chosen = { source, digest, summaryDigest, expectedVersion: inspection.version };
  const old = (await flow.read()).runtime.version;
  await assert.rejects(manage(flow, "bind", { ...chosen, expectedTaskVersion: old }), /409 .*skill_conflict/);
  await flow.command("abort");
  const version = (await flow.read()).runtime.version;
  await assert.rejects(manage(flow, "bind", { ...chosen, expectedTaskVersion: old }), /409 .*skill_conflict/);
  const fields = { ...chosen, expectedTaskVersion: version };
  await assert.rejects(manage(flow, "bind", { ...fields, summaryDigest: inspection.pin.summaryDigest }), /409 .*skill_conflict/);
  await manage(flow, "bind", fields);
  assert.equal((await flow.read()).autonomy.phase, "PAUSED");
  assert.deepEqual((await flow.read()).autonomy.skillPins, [inspection.candidate]);
  assert.equal(prompts.length, 1);
  await flow.command("retry");
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.equal(prompts.length, 2);
  assert.match(prompts[1]!, /复核后的第二版方法/);
  assert.ok(!prompts[1]!.includes(method));
});

test("预授权写入前发现技能变化，不提交文件也不占用实验预算", async t => {
  let root = "";
  const path = ".lin/experiments/evidence.txt";
  const flow = await lab(t, phase => {
    if (phase === "decide") return selection;
    install(root, "另一个未经核实的方法");
    return { decision: "act", reason: "记录结果", steps: [{ action: "write_file", path, content: "过期结果" }],
      success_condition: { kind: "file_exists", path } };
  }, options, cwd => { root = cwd; install(root); });
  await until(async () => ["PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  const state = (await flow.read()).autonomy;
  assert.equal(state.phase, "PAUSED");
  assert.match(state.reason, /技能.*版本/);
  assert.equal(state.jobActivities, undefined);
  assert.equal(state.decision.budget.spent, 0);
  assert.ok(!existsSync(join(flow.cwd, path)));
  assert.deepEqual(flow.calls, ["decide", "plan"]);
});
