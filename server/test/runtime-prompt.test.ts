// 从隔离 Server 和可控 HTTP 供应商核对科研任务实际发送的阶段材料。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { lab, selection, until } from "./runtime-inference-lab.js";

const achievement = { summary: "已记录验证结果", knowledge_update: [], next_question: "继续核对" };
const path = ".lin/experiments/data.txt";
const plan = {
  decision: "act", reason: "记录基线",
  steps: [{ action: "write_file", path, content: "42" }],
  success_condition: { kind: "file_exists", path },
};

test("规划和反思只收到本阶段的规则，权限和实测约束仍然生效", async t => {
  const prompts = new Map<string, string>();
  const flow = await lab(t, (phase, _, messages) => {
    prompts.set(phase, JSON.stringify(messages.filter(m => m.role === "system")));
    if (phase === "decide") return selection;
    return phase === "plan" ? plan : achievement;
  });
  await until(async () => Boolean((await flow.read()).autonomy.learning));
  assert.deepEqual(flow.calls, ["decide", "plan", "reflect"]);
  const planning = prompts.get("plan")!;
  const reflecting = prompts.get("reflect")!;
  assert.ok(!planning.includes("knowledge_update"), "规划不需要反思输出规则");
  assert.ok(!reflecting.includes("patch_file"), "反思不能接收文件操作说明");
  assert.match(planning, /success_condition/);
  assert.match(planning, /授权/);
  assert.match(reflecting, /knowledge_update/);
  assert.match(reflecting, /实测/);
  assert.ok(Buffer.byteLength(planning) < 5000 && Buffer.byteLength(reflecting) < 2500);
});

test("长技能保留所选方法、限制和版本，示例大段正文与目录留在本地", async t => {
  const skill = [
    "---", "name: scope", "description: 核对基线", "---",
    "## 方法", "记录原始基线并验证。", "## 示例", "大段示例".repeat(1800),
    "## 约束", "缺少记录时必须停止推断。",
  ].join("\n");
  let system = "";
  const flow = await lab(t, (_phase, _, messages) => {
    system = JSON.stringify(messages.filter(m => m.role === "system"));
    return { decision: "wait", reason: "等数据", candidates: [] };
  }, { skills: ["scope"] }, cwd => {
    const dir = join(cwd, ".agents/skills/scope");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), skill);
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.ok(!system.includes("大段示例"), "所选技能不能整包发送");
  assert.match(system, /scope/);
  assert.match(system, /记录原始基线并验证/);
  assert.match(system, /缺少记录时必须停止推断/);
  assert.ok(!system.includes(".agents"));
  assert.ok(system.includes("sha256:" + createHash("sha256").update(skill).digest("hex")));
});

test("决策和规划读取的长文只带相关事实、来源和版本，不携带机器状态", async t => {
  const document = ["# 本地实验", "无关附录内容".repeat(1800), "基线阈值为 42。", "非必要尾注".repeat(300)].join("\n");
  const requests = new Map<string, string>();
  const flow = await lab(t, (phase, context) => {
    requests.set(phase, JSON.stringify(context));
    if (phase === "decide") return selection;
    return { decision: "wait", reason: "等数据", steps: [] };
  }, {}, cwd => writeFileSync(join(cwd, "README.md"), document));
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  for (const body of requests.values()) {
    assert.ok(!body.includes("无关附录内容") && !body.includes("非必要尾注"), "长文不能整包发送");
    assert.match(body, /基线阈值为 42/);
    assert.match(body, /file:README.md/);
    assert.ok(body.includes("sha256:" + createHash("sha256").update(document).digest("hex")));
    assert.doesNotMatch(body, /project\.cwd|system\.memory|yf-inference-/);
    assert.ok(Buffer.byteLength(body) < 4096);
  }
});

test("文件补交后反思只接收实际回执和验收，原始写入与补交记录留在本地", async t => {
  const missing = ".lin/experiments/missing.txt";
  const content = "原始写入资料".repeat(600);
  const reflections: string[] = [];
  const flow = await lab(t, (phase, context) => {
    if (phase === "decide") return selection;
    if (phase === "reflect") {
      reflections.push(JSON.stringify(context));
      return achievement;
    }
    return { ...plan,
      steps: [plan.steps[0], { action: "write_file", path: missing, content }],
      success_condition: { kind: "file_exists", path: missing },
    };
  }, {}, cwd => mkdirSync(join(cwd, missing), { recursive: true }));
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  rmdirSync(join(flow.cwd, missing));
  await flow.command("retry");
  await until(async () => Boolean((await flow.read()).autonomy.approvalId));
  const pending = (await flow.read()).autonomy;
  await flow.api(flow.path + "/interventions/" + pending.approvalId, { decision: "approve" });
  await until(async () => (await flow.read()).autonomy.lastResult?.status === "succeeded");
  assert.equal(readFileSync(join(flow.cwd, missing), "utf8"), content);
  assert.equal(reflections.length, 2);
  assert.ok(!reflections[1].includes("fileRetry"), "补交清单不应发往供应商");
  assert.ok(!reflections.some(body => body.includes("原始写入资料")));
  assert.match(reflections[1], /missing\.txt/);
  assert.equal(JSON.parse(reflections[1]).result.evaluation.passed, true);
  assert.equal(JSON.parse(reflections[1]).result.status, "succeeded");
});

test("补发报告保留来源和实测目标，隐藏原作业指纹、发布锁与树中报告副本", async t => {
  const report = ".lin/experiments/source.json";
  const condition = { kind: "metric", path: report, key: "done", operator: "==", value: 1 };
  const prompts: string[] = [];
  const measurement = { program: process.execPath, args: ["measure.mjs"] };
  let repair = false;
  let policy = "";
  const flow = await lab(t, (phase, context, messages) => {
    if (repair && phase === "plan") policy = JSON.stringify(messages.filter(row => row.role === "system"));
    prompts.push(JSON.stringify(context));
    if (phase === "decide") return { ...selection, mission_condition: condition };
    if (phase === "reflect") return achievement;
    const first = !repair;
    repair = true;
    const patch = { source: report, metrics: [{ label: "验收", key: first ? "valid" : "done" }] };
    const update = { action: "update_component", component: "research", patch };
    return { ...plan, steps: first ? [{ action: "run_command", ...measurement }, update] : [update], success_condition: condition };
  }, { maxCycles: 4, permissions: { commands: [measurement] } }, cwd => {
    // 指标来自实验报告，模型只负责发布，不能直接写入验收数据。
    mkdirSync(join(cwd, ".lin/experiments"), { recursive: true });
    writeFileSync(join(cwd, "measure.mjs"), 'import { writeFileSync } from "node:fs"; writeFileSync(".lin/experiments/source.json", JSON.stringify({ done: 1, valid: true }));');
  });
  await until(async () => (await flow.read()).autonomy.phase === "PAUSED");
  await flow.command("retry");
  await until(async () => (await flow.read()).autonomy.phase === "COMPLETED");
  const input = JSON.parse(prompts[3]);
  assert.equal(input.source, report);
  assert.deepEqual(input.mission.condition, condition);
  assert.match(input.goal, /禁止重新运行/);
  assert.match(policy, /update_component/);
  assert.doesNotMatch(policy, /run_command|read_file|patch_file|read_horizon|hardware\(/);
  assert.doesNotMatch(prompts[3]!, /project\.files|README\.md|package\.json|"memory"|"previous"|"permissions"/);
  assert.deepEqual(input.fields, ["done"]);
  assert.match(input.version, /^sha256:[0-9a-f]{64}$/);
  assert.ok(prompts.every(body => !/pendingPublication|fingerprint|"jobId"|"job_id"/.test(body)),
    "报告身份与恢复锁属于服务端");
});

test("已确认项目记忆只带来源、版本和相关摘要，不发送历史复盘正文", async t => {
  let body = "";
  let memoryId = "";
  const flow = await lab(t, (_phase, context) => {
    body = JSON.stringify(context);
    return { decision: "wait", reason: "等待数据", candidates: [] };
  }, {}, async (cwd, api) => {
    const { memory } = await api("memory", {
      scope: "project", projectKey: cwd, kind: "episode", topics: ["基线"],
      content: "基线需在同一批数据上复核。",
      lesson: "冗余历史复盘".repeat(500),
    });
    memoryId = memory.id;
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const memory = JSON.parse(body).state.memory[0];
  assert.equal(memory?.id, memoryId);
  assert.equal(memory?.source, "user_explicit");
  assert.equal(memory?.content, "基线需在同一批数据上复核。");
  assert.ok(!body.includes("冗余历史复盘"), "项目经验不应整包发送");
  assert.doesNotMatch(body, /projectKey|yf-inference-/);
  assert.match(memory.version, /^sha256:[a-f0-9]{64}$/);
});

test("格式纠正只重发当前依据和校验提示，不回传整段无效回答", async t => {
  const calls: string[] = [];
  const flow = await lab(t, (_phase, _, messages) => {
    calls.push(JSON.stringify(messages));
    if (calls.length === 1) return { malformed: "长篇无效草稿".repeat(1500) };
    return { decision: "wait", reason: "等待数据", candidates: [] };
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.equal(calls.length, 2);
  assert.ok(!calls[1].includes("长篇无效草稿"), "模型纠错不应回授无效输出");
  assert.match(calls[1], /建立基线并保留报告/);
  assert.match(calls[1], /validation_error/);
  assert.ok(Buffer.byteLength(calls[1]) <= Buffer.byteLength(calls[0]) + 1024);
});

test("模型上下文不足以容纳必要权限和目标时先暂停，不冒险发送", async t => {
  const flow = await lab(t, () => ({ decision: "wait", reason: "等待资料", candidates: [] }),
    {}, undefined, undefined, { contextWindow: 512, maxTokens: 128 });
  await until(async () => ["WAITING", "PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  const { autonomy } = await flow.read();
  assert.deepEqual(flow.calls, []);
  assert.equal(autonomy.phase, "PAUSED");
  assert.match(autonomy.reason, /上下文/);
  assert.equal(autonomy.modelActivities?.length ?? 0, 0);
});

test("下一轮只引用最近结论和实际耗费，保留权限并去掉冗余历史与工具输出", async t => {
  let decided = false;
  const decisions: string[] = [];
  let planning = "";
  const flow = await lab(t, (phase, context) => {
    if (phase === "plan") {
      planning = JSON.stringify(context);
      return { ...plan, steps: [{ action: "read_file", path: "README.md" }],
        success_condition: { kind: "file_exists", path: "README.md" } };
    }
    if (phase === "reflect") return {
      ...achievement, knowledge_update: [{ key: "经验", value: "历史原始片段".repeat(200) }],
    };
    decisions.push(JSON.stringify(context));
    if (decided) return { decision: "wait", reason: "等待新数据", candidates: [] };
    decided = true;
    return selection;
  }, { maxCycles: 2 }, cwd => writeFileSync(join(cwd, "README.md"), "非必要工具回执".repeat(900)));
  await until(() => decisions.length === 2);
  const recent = JSON.parse(decisions[1]);
  assert.ok(!decisions[1].includes("历史原始片段"), "决策无需携带完整知识更新");
  assert.ok(!decisions[1].includes("非必要工具回执"));
  assert.equal(recent.previous.summary, achievement.summary);
  assert.equal(recent.tree.budget.spent, 0.3);
  assert.equal(recent.tree.nodes[0].attempts, 1);
  assert.deepEqual(JSON.parse(planning).permissions, { commands: [], writeRoots: [".lin/experiments"] });
  assert.equal((await flow.read()).autonomy.learning.knowledge_update[0].value.length, 1200);
});

/** 旧调用使用隔离用户设置，避免开发机项目环境覆盖受控供应商。 */
function isolateUserDefaults(t: TestContext) {
  for (const key of ["YUNFENG_MODEL_PROVIDER", "YUNFENG_MODEL_ID"]) {
    const saved = process.env[key];
    process.env[key] = "";
    t.after(() => {
      if (saved === undefined) delete process.env[key];
      else process.env[key] = saved;
    });
  }
}

test("配置的默认模型失效时不能改投另一可用提供商", async t => {
  isolateUserDefaults(t);
  const flow = await lab(t, () => ({ decision: "wait", reason: "等数据", candidates: [] }),
    { model: undefined }, cwd => writeFileSync(join(cwd, "..", "agent", "settings.json"), JSON.stringify({
      defaultProvider: "retired", defaultModel: "missing", retry: { enabled: false },
    })));
  await until(async () => ["WAITING", "PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  assert.deepEqual(flow.calls, []);
  const { autonomy } = await flow.read();
  assert.match(autonomy.reason, /模型|[Mm]odel/);
  assert.equal(autonomy.modelActivities?.length ?? 0, 0);
});

test("未显式选模型的旧调用采用用户默认，重启后继续固定原模型", async t => {
  isolateUserDefaults(t);
  const ref = { provider: "local", modelId: "lab" };
  const flow = await lab(t, () => ({ decision: "wait", reason: "等新数据", candidates: [], observe_paths: ["ready.txt"] }),
    { model: undefined, maxCycles: 2 }, cwd => writeFileSync(join(cwd, "..", "agent", "settings.json"), JSON.stringify({
      defaultProvider: ref.provider, defaultModel: ref.modelId,
    })));
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const saved = await flow.read();
  assert.deepEqual(saved.model, ref);
  assert.deepEqual(saved.autonomy.modelActivities[0].model, ref);
  await flow.restart(() => writeFileSync(join(flow.cwd, "ready.txt"), "新数据"));
  await until(async () => (await flow.read()).autonomy.modelActivities?.length === 2);
  const restored = await flow.read();
  assert.deepEqual(restored.model, ref);
  assert.deepEqual(restored.autonomy.modelActivities[1].model, ref);
});

test("技能折行限制保持完整，同一方法的重复描述只能发送一次", async t => {
  const repeated = "详细记录当前的测量与输出。";
  const skill = [
    "---", "name: method", "description: 复核测量", "---",
    "## 方法", repeated.repeat(120), "必须使用不同批次的独立样本并在汇总之前", "核对批次标签。",
  ].join("\n");
  let system = "";
  const flow = await lab(t, (_phase, _, messages) => {
    system = JSON.stringify(messages.filter(m => m.role === "system"));
    return { decision: "wait", reason: "等待", candidates: [] };
  }, { skills: ["method"] }, cwd => {
    const dir = join(cwd, ".agents/skills/method");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), skill);
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.match(system, /必须使用不同批次的独立样本并在汇总之前\s*核对批次标签/);
  assert.equal(system.split(repeated).length, 2);
});

test("真实科研验收技能保留来源，SDK 系统提示中不发送项目绝对目录", async t => {
  let payload = "";
  const flow = await lab(t, (_phase, _, messages) => {
    payload = JSON.stringify(messages);
    return { decision: "wait", reason: "等数据", candidates: [] };
  }, { skills: ["experimental-design"] }, cwd => {
    const dir = join(cwd, ".agents/skills/experimental-design");
    mkdirSync(dir, { recursive: true });
    const original = new URL("../../.agents/skills/experimental-design/SKILL.md", import.meta.url);
    copyFileSync(original, join(dir, "SKILL.md"));
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.match(payload, /experimental-design sha256:/);
  assert.ok(!payload.includes("yf-inference-"), "SDK 的 cwd 不能暴露本机目录");
  assert.ok(!payload.includes("allowed-tools"));
});

test("窗口较小时先压缩证据，保留目标、相对预算、关键文件及来源版本", async t => {
  const goal = "建立实验基线并保留报告";
  const material = Array.from({ length: 150 }, (_, i) => "实验基线第" + i + "项已记录。").join("\n");
  let body = "";
  const flow = await lab(t, (_, __, messages) => {
    body = JSON.stringify(messages);
    return { decision: "wait", reason: "等数据", candidates: [] };
  }, { message: goal }, cwd => {
    writeFileSync(join(cwd, "README.md"), material);
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ notes: material }));
  }, undefined, { contextWindow: 6500, maxTokens: 1000 });
  await until(async () => ["WAITING", "PAUSED", "FAILED"].includes((await flow.read()).autonomy.phase));
  assert.deepEqual(flow.calls, ["decide"], "可以压缩文件时不应放弃整个阶段");
  assert.ok(Buffer.byteLength(body) < 5500);
  assert.equal(body.split(goal).length, 2, "同一个任务目标只出现一次");
  assert.match(body, /file:README.md/);
  assert.match(body, /实验基线第0项/);
  assert.match(body, /sha256:/);
  assert.match(body, /budget/);
});

test("缺失和不可读的文件分别呈现，错误中的本机路径不进入请求", async t => {
  let payload = "";
  const flow = await lab(t, (_phase, context) => {
    payload = JSON.stringify(context);
    return { decision: "wait", reason: "核对基线", candidates: [] };
  }, {}, cwd => mkdirSync(join(cwd, "README.md")));
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const facts = JSON.parse(payload).state.facts;
  const valueFor = (file: string) => facts.find((fact: { key: string }) => fact.key === "file:" + file)?.value;
  assert.deepEqual(valueFor("package.json"), { missing: true });
  assert.deepEqual(valueFor("README.md"), { unavailable: true });
  assert.doesNotMatch(payload, /yf-inference-|ENOENT|stat '/);
});

test("目标已附的项目说明仅出现一次，仍可定位到原文件版本", async t => {
  const material = "基线实验记录专用说明。".repeat(45);
  let payload = "";
  const flow = await lab(t, (_phase, context) => {
    payload = JSON.stringify(context);
    return { decision: "wait", reason: "等现场数据", candidates: [] };
  }, { message: "建立本机基线。\n" + material }, cwd => writeFileSync(join(cwd, "README.md"), material));
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.equal(payload.split(material).length - 1, 1);
  assert.match(payload, /file:README.md/);
  assert.ok(payload.includes("sha256:" + createHash("sha256").update(material).digest("hex")));
});

test("规划请求保留所选节点的身份与目标，只发送一次相同目标", async t => {
  const objective = selection.candidates[0]!.objective;
  let payload = "";
  const flow = await lab(t, (phase, context) => {
    if (phase === "decide") return selection;
    payload = JSON.stringify(context);
    return { decision: "wait", reason: "等待测量", steps: [] };
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  const { node, mission } = JSON.parse(payload);
  assert.ok(node.id);
  assert.equal(node.objective, objective);
  assert.equal(mission.objective, "建立基线并保留报告");
  assert.equal(payload.split(objective).length - 1, 1);
});
