// 通过隔离 Server 的实际模型请求验证短材料和明确观察范围。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lab, selection, until, wait } from "./runtime-inference-lab.js";

test("短材料同样按需注入，未选实验、无关说明和 Git 私有文件名留在项目", async t => {
  const requests = new Map<string, string>();
  const prior = ".lin/experiments/archive.json";
  const archive = JSON.stringify({ label: "历史实验内部标记", result: 12 });
  const hash = createHash("sha256").update(archive).digest("hex");
  const flow = await lab(t, (phase, context) => {
    requests.set(phase, JSON.stringify(context));
    return phase === "decide" ? selection : wait;
  }, {}, cwd => {
    execFileSync("git", ["init", "--quiet"], { cwd, windowsHide: true });
    mkdirSync(join(cwd, ".lin/experiments"), { recursive: true });
    writeFileSync(join(cwd, prior), archive);
    writeFileSync(join(cwd, ".env.private-marker"), "内部占位");
    writeFileSync(join(cwd, "README.md"), "基线按第七组计算。\n不相干的电话簿。");
    writeFileSync(join(cwd, "package.json"), '{"description":"应用部署说明"}');
  });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  assert.deepEqual(flow.calls, ["decide", "plan"]);
  for (const body of requests.values()) {
    assert.match(body, /基线按第七组计算/);
    assert.ok(body.includes("file:" + prior) && body.includes(hash));
    assert.doesNotMatch(body, /历史实验内部标记|不相干的电话簿|应用部署说明|private-marker/);
  }
});

test("明确等待的短数据到达后，决策与规划保留选定证据而不扩大到其他文件", async t => {
  const path = "incoming.json";
  const input = JSON.stringify({ samples: [3, 12, 9] });
  const requests: string[] = [];
  const flow = await lab(t, (phase, context) => {
    if (!requests.length && phase === "decide" && !JSON.stringify(context).includes("file:" + path)) {
      return { ...wait, observe_paths: [path], candidates: [] };
    }
    requests.push(JSON.stringify(context));
    return phase === "decide" ? selection : wait;
  }, { maxCycles: 3 });
  await until(async () => (await flow.read()).autonomy.phase === "WAITING");
  writeFileSync(join(flow.cwd, path), input);
  await until(async () => requests.length === 2 && (await flow.read()).autonomy.phase === "WAITING");
  assert.deepEqual(flow.calls, ["decide", "decide", "plan"]);
  for (const raw of requests) {
    const { facts } = JSON.parse(raw).state;
    const sample = facts.find((row: { key: string }) => row.key === "file:" + path);
    assert.equal(sample.value, input);
    assert.ok(sample.version.endsWith(createHash("sha256").update(input).digest("hex")));
  }
});
