// 核对任务原始节点、逐轮压缩产物与唯一结算。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";

export function verify(root, options, task, summary, prior) {
  const state = task.autonomy;
  const folder = join(options.cwd, ".lin/experiments");
  assert.equal(state.phase, "COMPLETED");
  assert.equal(state.goal, options.message);
  assert.equal(state.revisions[0].message, prior.message);
  assert.equal(readFileSync(join(folder, "baseline.json"), "utf8"), prior.baseline);
  assert.equal(state.decision.assessment.status, "met");
  assert.equal(state.decision.budget.limit, 2);
  assert.ok(state.decision.budget.spent <= 2);
  // 新节点会使旧关系建议缓存失效。只排除该派生字段，逐项核对原作业、说明和实测结果。
  const facts = ({ relevance, ...node }) => node;
  assert.deepEqual(facts(state.decision.nodes.find(n => n.id === prior.first.id)), facts(prior.first));
  const jobs = summary.entries.filter(e => e.kind === "job");
  assert.equal(new Set(jobs.map(e => e.attemptId)).size, jobs.length);
  assert.equal(jobs.filter(e => e.status !== "settled").length, 0);
  const report = verifyFiles(root, options.cwd, folder, state.decision.assessment);
  assert.equal(jobs.length, report.trials + 1);
  assert.equal(summary.requests.used + summary.requests.reserved <= 18, true);
  const result = { taskId: task.id, runtime: task.runtime, report, proof: state.decision.assessment,
    cycles: state.cycle, jobs, requests: summary.requests, tokens: summary.tokens, budget: summary.decision };
  writeFileSync(join(root, "result.json"), JSON.stringify(result, null, 2));
  return result;
}

function verifyFiles(root, cwd, folder, proof) {
  const input = readFileSync(join(cwd, "telemetry.dat"));
  const runs = readFileSync(join(folder, "runs.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.ok(runs.length >= 2);
  assert.equal(new Set(runs.map(r => r.candidateId)).size, runs.length);
  for (const row of runs) {
    const data = readFileSync(join(folder, "runs", row.candidateId + ".bin"));
    assert.equal(data.length, row.bytes);
    const output = row.codec === "gzip" ? gunzipSync(data) : brotliDecompressSync(data);
    assert.ok(output.equals(input));
    assert.equal(row.inputSha256, readFileSync(join(root, "input.sha256"), "utf8"));
  }
  const winner = runs.at(-1);
  assert.equal(proof.candidateId, winner.candidateId);
  const improvement = (runs[0].bytes - winner.bytes) * 100 / runs[0].bytes;
  assert.ok(improvement >= 10);
  return { trials: runs.length, initial: runs[0].bytes, final: winner.bytes, improvement, codec: winner.codec, level: winner.level };
}
