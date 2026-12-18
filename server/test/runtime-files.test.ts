// 通过隔离 HTTP 端口检查稳定文件观察和同一目录下的独立订阅。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { lab, until } from "./runtime-inference-lab.js";

test("科研观察不为可读但未写完的中间态请求模型，回到原值保持静默", async t => {
  const observations: string[] = [];
  const flow = await lab(t, (_phase, context) => {
    observations.push(JSON.stringify(context));
    return { decision: "wait", reason: "等待新数据", candidates: [], observe_paths: ["README.md"] };
  }, { maxCycles: 8 }, cwd => writeFileSync(join(cwd, "README.md"), "初始记录"));
  const waiting = async () => (await flow.read()).autonomy.phase === "WAITING";
  await until(waiting);
  const write = (s: string) => writeFileSync(join(flow.cwd, "README.md"), s);
  await delay(300);
  assert.equal((await flow.api("runtime/metrics")).watchedDirectories, 1);
  write("临时记录");
  await delay(95);
  write("初始记录");
  await delay(500);
  assert.equal(observations.length, 1);
  write("开始写入");
  await delay(95);
  write("记录完成");
  await until(async () => observations.length > 1 && await waiting());
  assert.equal(observations.length, 2);
  assert.match(observations[1], /记录完成/);
  assert.doesNotMatch(observations[1], /开始写入|临时记录/);
});
