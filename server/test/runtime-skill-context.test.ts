// 通过隔离服务的实际推理请求核实选中方法、约束与原版本的传递范围。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

function install(cwd: string, folder: ".agents" | ".lin", name: string, body: string) {
  const dir = join(cwd, folder, "skills", name);
  const source = ["---", "name: " + name, "description: 核对基线", "---", body].join("\n");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), source);
  return "sha256:" + createHash("sha256").update(source).digest("hex");
}

test("同一次推理只发送一份共用方法，各技能的限制和固定来源仍可核对", async t => {
  const shared = "按独立批次记录原始读数并复测离群点。";
  const first = "未经批准不得出具验收结论。";
  const second = "报告必须注明缺测的样本。";
  const requests: string[] = [];
  let baseline = "", verify = "";
  const flow = await lab(t, (phase, _, messages) => {
    requests.push(JSON.stringify(messages));
    return phase === "decide" ? selection : wait;
  }, { skills: ["baseline", "verify"] }, cwd => {
    baseline = install(cwd, ".lin", "baseline", shared + "\n## 权限\n" + first);
    verify = install(cwd, ".agents", "verify", shared + "\n## 约束\n" + second);
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  const { skillPins } = (await flow.read()).autonomy;
  assert.equal(skillPins[0].source, "project");
  assert.equal(skillPins[1].source, "workspace");
  for (const request of requests) {
    assert.equal(request.split(shared).length - 1, 1);
    assert.ok(request.includes(first) && request.includes(second));
    assert.ok(request.includes("baseline " + baseline) && request.includes("verify " + verify));
  }
});

test("定界的本机路径只用稳定短引用，紧邻的权限限制、相对文件和链接保持完整", async t => {
  const local = "C:\\Lab work\\local-seed\\batch.tsv";
  const body = [
    "## 权限", "禁止传出 `" + local + "` 的原始测量。",
    "核对 `" + local + "` 时必须只读。",
    "禁止修改 `/home/local-seed/results.json` 或 `\\\\archive\\local-seed\\raw`。",
    "## 方法", "使用 `data/raw.tsv` 和 https://example.org/protocol 核对版本。",
    "保留 `资料/样本.tsv` 中的输入/输出关系。",
  ].join("\n");
  let payload = "", version = "";
  const flow = await lab(t, (_phase, _, messages) => {
    payload = JSON.stringify(messages);
    return { decision: "wait", reason: "等实验数据", candidates: [] };
  }, { skills: ["readonly"] }, cwd => { version = install(cwd, ".lin", "readonly", body); });
  await until(async () => ["PAUSED", "WAITING"].includes((await flow.read()).autonomy.phase));
  assert.ok(payload.includes("保留 `资料/样本.tsv` 中的输入/输出关系。"));
  assert.ok(!payload.includes("local-seed"), "本机路径不可外发");
  assert.ok(payload.includes("readonly " + version));
  const ref = payload.match(/禁止传出 `(本机路径#\d+)` 的原始测量。/u)?.[1];
  assert.ok(ref && payload.includes("核对 `" + ref + "` 时必须只读。"));
  assert.match(payload, /禁止修改 `本机路径#\d+` 或 `本机路径#\d+`。/u);
  assert.ok(payload.includes("使用 `data/raw.tsv` 和 https://example.org/protocol 核对版本。"));
});

test("技能路径边界不明或投影后超限时暂停核对，不向模型发送半条限制或本机地址", async t => {
  let version = "";
  const flow = await lab(t, () => ({ decision: "wait", reason: "等数据", candidates: [] }),
    { skills: ["restricted"] }, cwd => {
      version = install(cwd, ".lin", "restricted", "## 权限\n禁止改写 C:\\Lab work\\local-seed\\results.tsv 的复核原件。");
    });
  await until(async () => ["PAUSED", "FAILED", "WAITING"].includes((await flow.read()).autonomy.phase));
  const { autonomy } = await flow.read();
  assert.deepEqual(flow.calls, []);
  assert.equal(autonomy.phase, "PAUSED");
  assert.match(autonomy.reason, /技能.*本机路径/u);
  assert.ok(!autonomy.reason.includes("local-seed"));
  assert.equal(autonomy.skillPins[0].digest, version);

  async function blocked(name: string, body: string, reason: RegExp) {
    install(flow.cwd, ".lin", name, body);
    const { task } = await flow.api("tasks", {
      mode: "research", cwd: flow.cwd, message: "核对基线", skills: [name], model: flow.task.model, maxCycles: 1,
    });
    const read = async () => (await flow.api("tasks/" + task.id)).task.autonomy;
    await until(async () => ["PAUSED", "FAILED", "WAITING"].includes((await read()).phase));
    assert.deepEqual(flow.calls, []);
    const state = await read();
    assert.equal(state.phase, "PAUSED");
    assert.match(state.reason, reason);
  }
  await blocked("adjacent", "## 权限\n禁止复制/home/local-seed/results.tsv的原始测量。", /技能.*本机路径/u);
  await blocked("dense", "禁止改写" + "`C:\\a`、".repeat(80) + "以及最后一项。", /技能.*过长/u);
});
