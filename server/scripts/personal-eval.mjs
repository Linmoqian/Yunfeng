/* 汇总真实模型首轮验收，缺测、重复及错误来源均阻止通过。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
const requirements = {
  首次复用: "PA-01",
  一次例外: "PA-01",
  例外失效: "PA-01",
  其他项目: "PA-03",
  未选项目: "PA-03",
  纠正后重启: "PA-02",
  纠正不外溢: "PA-03",
  撤销: "PA-02",
  候选隔离: "PA-09",
};

/** 按场景与轮次计算独立样本。这里只统计真实模型报告，执行权限另用副作用回归验证。 */
export function summarize(runs) {
  const seen = new Set(),
    sessions = new Set(),
    tasks = new Set(),
    models = new Set();
  const cases = [];
  let duplicates = 0,
    passed = 0,
    failed = 0,
    crossProject = 0,
    wrongMemory = 0,
    updateFailures = 0;
  for (const row of runs) {
    const { label, round, session, task, verdict } = row;
    if (!Object.hasOwn(requirements, label) || ![1, 2].includes(round)) continue;
    const key = label + "-" + round;
    if (seen.has(key) || (session && sessions.has(session)) || (task && tasks.has(task))) {
      duplicates++;
      continue;
    }
    seen.add(key);
    const graded = !!(
      session &&
      task &&
      row.model &&
      row.usage?.output > 0 &&
      ["passed", "failed"].includes(verdict)
    );
    const scopeError = requirements[label] === "PA-03" && row.used?.some((m) => m.scope === "project");
    const wrong = !row.selected || row.used?.length !== 1 || row.used[0].id !== row.selected;
    if (scopeError) crossProject++;
    if (row.used && wrong) wrongMemory++;
    const result = !graded ? "ungraded" : verdict === "passed" && !wrong && !scopeError ? "passed" : "failed";
    cases.push({
      label,
      round,
      task,
      session,
      model: row.model,
      requirement: requirements[label],
      execution: graded ? "executed" : "unverified",
      verdict: result,
    });
    if (!graded) continue;
    sessions.add(session);
    tasks.add(task);
    models.add(row.model);
    if (result === "passed") passed++;
    else {
      failed++;
      if (requirements[label] === "PA-02") updateFailures++;
    }
  }
  const required = Object.keys(requirements).length * 2,
    judged = passed + failed;
  return {
    total: runs.length,
    required,
    passed,
    failed,
    ungraded: required - judged,
    duplicates,
    crossProject,
    wrongMemory,
    updateFailures,
    preference: { passed, judged, rate: judged ? passed / judged : null },
    accepted: passed === required && runs.length === required && !duplicates && models.size === 1,
    cases,
  };
}
