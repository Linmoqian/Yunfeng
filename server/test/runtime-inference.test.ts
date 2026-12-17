// 从隔离 HTTP 任务入口验证模型请求、已提交结果与阶段恢复。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { lab, replay, selection, until, wait } from "./runtime-inference-lab.js";

test("规划请求在途时硬中断，保留已提交的决定、原轮次与未知费用", async t => {
  const flow = await lab(t, phase => phase === "decide" ? selection : undefined);
  await until(() => flow.calls.includes("plan"));
  await flow.restart();
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  const saved = await flow.read();
  assert.equal(saved.runtime.runId, flow.task.runtime.runId);
  assert.equal(saved.autonomy.cycle, 1);
  assert.equal(saved.autonomy.maxCycles, 1);
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  assert.match(saved.autonomy.reason, /推理.*费用.*未知/);
  const [decision, plan] = saved.autonomy.modelActivities;
  assert.equal(decision.status, "succeeded");
  assert.equal(decision.model.modelId, "lab");
  assert.equal(plan.phase, "plan");
  assert.equal(plan.status, "unknown");
  assert.equal(plan.costStatus, "unknown");
  assert.equal(plan.attempt, 1);
  assert.ok(plan.attemptId && plan.activityId && plan.attemptId !== plan.activityId);
  assert.equal(saved.autonomy.inferenceCache, undefined);
  assert.equal(saved.autonomy.observation, undefined);
});

test("手动重试未确认的计划时复用同轮决策，保留原活动并切换尝试身份", async t => {
  let release = false;
  const flow = await lab(t, phase => phase === "decide" ? selection : release ? wait : undefined);
  await until(() => flow.calls.includes("plan"));
  await flow.restart();
  const before = (await flow.read()).autonomy.modelActivities[1];
  release = true;
  await flow.command("retry");
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const { autonomy } = await flow.read();
  assert.deepEqual(flow.calls, ["decide", "plan", "plan"]);
  assert.equal(autonomy.cycle, 1);
  assert.equal(autonomy.maxCycles, 1);
  assert.equal(autonomy.plan.reason, wait.reason);
  assert.equal(autonomy.modelActivities.length, 3);
  const second = autonomy.modelActivities[2];
  assert.equal(second.activityId, before.activityId);
  assert.notEqual(second.attemptId, before.attemptId);
  assert.equal(second.attempt, 2);
  assert.equal(second.status, "succeeded");
  assert.equal(autonomy.modelActivities[1].costStatus, "unknown");
  assert.equal(autonomy.inferenceCache, undefined);
});

test("格式修正与显式重试共用同一活动的两次尝试上限", async t => {
  let release = false;
  const flow = await lab(t, phase => phase === "decide" ? selection : release ? { steps: [] } : undefined);
  await until(() => flow.calls.includes("plan"));
  await flow.restart();
  release = true;
  await flow.command("retry");
  await until(async () => ["PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  const { autonomy } = await flow.read();
  assert.deepEqual(flow.calls, ["decide", "plan", "plan"]);
  assert.equal(autonomy.phase, "PAUSED");
  assert.match(autonomy.reason, /推理.*上限/);
  assert.equal(autonomy.modelActivities.at(-1).attempt, 2);
  assert.equal(autonomy.modelActivities.at(-1).status, "failed");
});

test("硬中断后观察事实变化时不得继续旧决策或发出过期计划", async t => {
  let release = false;
  const flow = await lab(t, phase => phase === "decide" ? selection : release ? wait : undefined);
  await until(() => flow.calls.includes("plan"));
  await flow.restart();
  writeFileSync(join(flow.cwd, "README.md"), "新的目标数据");
  release = true;
  await flow.command("retry");
  await until(async () => ["PAUSED", "WAITING", "FAILED"].includes((await flow.read()).autonomy.phase));
  const { autonomy } = await flow.read();
  assert.equal(autonomy.phase, "PAUSED");
  assert.match(autonomy.reason, /事实.*变化/);
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  assert.equal(autonomy.cycle, 1);
});

test("计划已保存后硬中断，只换审批身份，不消耗新轮次或重做计划", async t => {
  const plan = {
    decision: "act", reason: "保存基线",
    steps: [{ action: "write_file", path: "baseline.txt", content: "baseline" }],
    success_condition: { kind: "file_exists", path: "baseline.txt" },
  };
  const flow = await lab(t, phase => phase === "decide" ? selection : plan);
  await until(async () => Boolean((await flow.read()).autonomy.approvalId));
  const original = (await flow.read()).autonomy;
  await flow.restart();
  const paused = (await flow.read()).autonomy;
  assert.equal(paused.phase, "PAUSED");
  assert.equal(paused.approvalId, undefined);
  await flow.command("retry");
  await until(async () => Boolean((await flow.read()).autonomy.approvalId));
  const saved = (await flow.read()).autonomy;
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  assert.notEqual(saved.approvalId, original.approvalId);
  assert.deepEqual(saved.plan, original.plan);
  assert.equal(saved.planVersion, 1);
  assert.equal(saved.cycle, original.cycle);
  assert.equal(saved.maxCycles, original.maxCycles);
  assert.equal(saved.decision.budget.spent, 0);
  assert.equal(existsSync(join(flow.cwd, "baseline.txt")), false);
});

test("反思中断后按原作业接续，仅重试反思，不重写产物或重复记账", async t => {
  let release = false;
  const path = ".lin/experiments/baseline.txt";
  const flow = await lab(t, phase => {
    if (phase === "decide") return selection;
    if (phase === "plan") return {
      decision: "act", reason: "记录基线",
      steps: [{ action: "write_file", path, content: "42" }], success_condition: { kind: "file_exists", path },
    };
    if (release) return { summary: "已记录实际基线", knowledge_update: [], next_question: "继续复核" };
  });
  await until(() => flow.calls.includes("reflect"));
  const evidence = join(flow.cwd, path);
  const before = statSync(evidence, { bigint: true }).mtimeNs;
  const { autonomy } = await flow.read();
  assert.equal(autonomy.result.status, "succeeded");
  await flow.restart();
  const resumed = (await flow.read()).autonomy;
  assert.equal(resumed.phase, "PAUSED");
  assert.equal(resumed.jobId, autonomy.jobId);
  assert.equal(resumed.decision.budget.spent, 0.3);
  release = true;
  await flow.command("retry");
  await until(async () => Boolean((await flow.read()).autonomy.learning));
  const saved = (await flow.read()).autonomy;
  assert.equal(saved.lastResult.job_id, autonomy.jobId);
  assert.equal(saved.decision.nodes[0].attempts, 1);
  assert.equal(saved.decision.nodes[0].status, "succeeded");
  assert.equal(saved.decision.budget.spent, 0.3);
  assert.equal(saved.cycle, 1);
  assert.equal(readFileSync(evidence, "utf8"), "42");
  assert.equal(statSync(evidence, { bigint: true }).mtimeNs, before);
  assert.deepEqual(flow.calls, ["decide", "plan", "reflect", "reflect"]);
});

test("观察尚未完成就硬中断，原任务重新读取重启前刚变化的文件", async t => {
  let reading = false;
  const files = createServer(socket => {
    socket.on("error", () => socket.destroy());
    const reader = createInterface({ input: socket });
    reader.once("error", () => reader.close());
    reader.once("line", text => {
      if (JSON.parse(text).request?.request?.action === "read_many") reading = true;
      else socket.destroy();
    });
  });
  await new Promise<void>(resolve => files.listen(0, "127.0.0.1", resolve));
  const address = files.address();
  assert.ok(address && typeof address === "object");
  const keys = ["YUNFENG_RESEARCH_NATIVE", "YUNFENG_APP_PORT", "YUNFENG_APP_TOKEN"];
  const values = keys.map(key => process.env[key]);
  t.after(() => {
    files.close();
    keys.forEach((key, i) => {
      if (values[i] === undefined) delete process.env[key];
      else process.env[key] = values[i];
    });
  });
  process.env.YUNFENG_RESEARCH_NATIVE = "2";
  process.env.YUNFENG_APP_PORT = String(address.port);
  process.env.YUNFENG_APP_TOKEN = "test-only";
  let facts = "";
  const flow = await lab(t, (_, context) => {
    facts = JSON.stringify(context);
    return { ...wait, candidates: [] };
  }, { message: "核对 README.md 中的观察值" }, cwd => writeFileSync(join(cwd, "README.md"), "旧的观察值"));
  await until(() => reading);
  const first = await flow.read();
  assert.equal(first.autonomy.phase, "OBSERVING");
  assert.equal(first.autonomy.cycle, 0);
  assert.deepEqual(flow.calls, []);
  await flow.restart(() => {
    keys.forEach(key => { delete process.env[key]; });
    writeFileSync(join(flow.cwd, "README.md"), "新的观察值");
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const saved = await flow.read();
  assert.equal(saved.runtime.runId, first.runtime.runId);
  assert.equal(saved.autonomy.cycle, 1);
  assert.deepEqual(flow.calls, ["decide"]);
  assert.match(facts, /新的观察值/);
  assert.doesNotMatch(facts, /旧的观察值/);
});

test("等待数据的计划在重启后只核对事实，新输入抵达才开启下一轮", async t => {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), { maxCycles: 3 });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const original = (await flow.read()).autonomy;
  await flow.restart();
  await until(async () => {
    const { autonomy } = await flow.read();
    return (autonomy.phase === "WAITING" && autonomy.reason !== original.reason) || autonomy.cycle > 1;
  });
  const saved = (await flow.read()).autonomy;
  assert.equal(saved.phase, "WAITING");
  assert.equal(saved.cycle, 1);
  assert.equal(saved.planVersion, original.planVersion);
  assert.deepEqual(saved.plan, original.plan);
  assert.deepEqual(flow.calls, ["decide"]);
  writeFileSync(join(flow.cwd, "ready.txt"), "新的输入");
  await until(async () => {
    const { autonomy } = await flow.read();
    return autonomy.phase === "WAITING" && autonomy.cycle === 2;
  });
  assert.deepEqual(flow.calls, ["decide", "decide"]);
});

test("推理活动在详情、列表和事件中可核对用量，不泄露观察或缓存", async t => {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), {},
    cwd => writeFileSync(join(cwd, "README.md"), "仅供模型核对的原始标记"),
    { prompt_tokens: 11, completion_tokens: 4, total_tokens: 15 });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const saved = await flow.read();
  const events = await replay(flow, saved.lastEventSeq);
  const { tasks } = await flow.api("tasks");
  assert.doesNotMatch(JSON.stringify({ saved, tasks, events }), /仅供模型核对的原始标记|"inferenceCache"|"observation"/);
  const activity = saved.autonomy.modelActivities[0];
  assert.deepEqual(tasks[0].autonomy.modelActivities[0], activity);
  const rows = events.filter(e => e.type === "task_updated").map(e => e.data.autonomy?.modelActivities?.[0]).filter(Boolean);
  assert.equal(rows[0].status, "running");
  assert.equal(rows[0].costStatus, "reserved");
  assert.equal(rows[0].attemptId, activity.attemptId);
  assert.deepEqual(rows.at(-1), activity);
  assert.equal(activity.status, "succeeded");
  assert.equal(activity.version, 1);
  assert.equal(activity.costStatus, "unknown");
  assert.deepEqual(activity.usage, { inputTokens: 11, outputTokens: 4, totalTokens: 15 });
  assert.match(activity.receipt, /^sha256:[0-9a-f]{64}$/);
});

test("外部模型服务失败时记为未知，SDK 配置不能隐式重发或泄露错误正文", async t => {
  const flow = await lab(t, () => Response.json({ error: { message: "不应展示的提供商错误" } }, { status: 503 }),
    {}, cwd => writeFileSync(join(cwd, "..", "agent", "settings.json"), JSON.stringify({
      retry: { enabled: true, maxRetries: 1, baseDelayMs: 10, provider: { maxRetries: 1 } },
    })));
  await until(async () => ["PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  const { autonomy } = await flow.read();
  assert.deepEqual(flow.calls, ["decide"]);
  assert.equal(autonomy.phase, "PAUSED");
  assert.equal(autonomy.interruptedPhase, "PLANNING");
  assert.equal(autonomy.modelActivities[0].status, "unknown");
  assert.equal(autonomy.modelActivities[0].costStatus, "unknown");
  assert.match(autonomy.reason, /503/);
  assert.doesNotMatch(JSON.stringify(autonomy), /不应展示的提供商错误/);
});

test("推理达到上限后重复点击继续不得换轮次绕过限制", async t => {
  const flow = await lab(t, () => Response.json({ error: { message: "busy" } }, { status: 503 }));
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  for (let i = 0; i < 3; i++) {
    await flow.command("retry");
    await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  }
  assert.deepEqual(flow.calls, ["decide", "decide"]);
  const saved = (await flow.read()).autonomy;
  assert.equal(saved.cycle, 1);
  assert.equal(saved.maxCycles, 1);
  assert.equal(saved.modelActivities.length, 2);
  assert.match(saved.reason, /上限/);
});

test("重启后补充新目标要重新决策，不得再次申请旧计划的授权", async t => {
  let changed = false;
  const flow = await lab(t, phase => {
    if (changed) return { ...wait, candidates: [] };
    if (phase === "decide") return selection;
    return {
      decision: "act", reason: "等待批准旧动作",
      steps: [{ action: "write_file", path: "old.txt", content: "old" }],
      success_condition: { kind: "file_exists", path: "old.txt" },
    };
  });
  await until(async () => Boolean((await flow.read()).autonomy.approvalId));
  await flow.restart();
  changed = true;
  await flow.api(flow.path + "/commands", { type: "prompt", message: "停止写入，只等新数据" });
  await until(async () => {
    const { autonomy } = await flow.read();
    return Boolean(autonomy.approvalId) || autonomy.plan?.decision === "wait";
  });
  const saved = (await flow.read()).autonomy;
  assert.deepEqual(flow.calls, ["decide", "plan", "decide"]);
  assert.equal(saved.approvalId, undefined);
  assert.equal(saved.plan.decision, "wait");
  assert.equal(saved.planVersion, 2);
  assert.equal(existsSync(join(flow.cwd, "old.txt")), false);
});


test("等待仅登记的资料时无关项目变动不耗轮次，停服期间真正到达的数据只唤醒一次", async t => {
  const flow = await lab(t, () => ({ ...wait, candidates: [] }), { maxCycles: 4 });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const restart = async (path: string, value: string) => {
    const version = (await flow.read()).runtime.version;
    await flow.restart(() => writeFileSync(join(flow.cwd, path), value));
    await until(async () => {
      const current = await flow.read();
      return current.runtime.version > version && current.autonomy.phase === "WAITING";
    });
  };
  await restart("unrelated.log", "写给另一个实验");
  assert.equal((await flow.read()).autonomy.cycle, 1);
  assert.deepEqual(flow.calls, ["decide"]);
  await restart("ready.txt", "新资料");
  assert.deepEqual(flow.calls, ["decide", "decide"]);
  await restart("ready.txt", "新资料");
  assert.deepEqual(flow.calls, ["decide", "decide"]);
});
