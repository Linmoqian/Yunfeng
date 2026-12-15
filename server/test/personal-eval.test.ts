/* 校验个人智能体评测的缺测、失败和重复样本处理。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize } from "../scripts/personal-eval.mjs";

test("缺测不能补作成功，同一轮重复样本和跨项目误用都阻止验收", () => {
  assert.equal(summarize([]).preference.rate, null);
  const row = {
    label: "其他项目",
    round: 1,
    model: "local",
    session: "a",
    task: "1",
    usage: { output: 8 },
    verdict: "passed",
    selected: "global",
    used: [{ id: "global", scope: "global" }],
  };
  const report = summarize([
    row,
    row,
    { ...row, round: 2, task: "2", session: "b", verdict: "failed", used: [{ id: "project", scope: "project" }] },
  ]);
  assert.equal(report.duplicates, 1);
  assert.equal(report.crossProject, 1);
  assert.equal(report.ungraded, 16);
  assert.equal(report.preference.rate, 0.5);
  assert.equal(report.accepted, false);
});
