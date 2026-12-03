/* 验证写作台只从同项目的可追溯科研记录推荐并收纳素材。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TaskState } from "../src/services/taskService.ts";
import { agentReferences, paperMaterialPreference, paperMaterialSuggestions, samePaperProject, taskResearchMaterials } from "../src/features/workbench/research-tools/researchMaterials.ts";
import { academicDraftNotices } from "../src/features/workbench/research-tools/academicDraft.ts";

const time = "2026-11-30T12:00:00.000Z";
function research(cwd: string): TaskState {
  const literature = { domain: "literature", available: true, path: ".lin/experiments/search.json", data: {
    schemaVersion: 1, retrievedAt: time, sources: [
      { title: "Valid research index", url: "https://doi.org/10.1234/paper", doi: "10.1234/paper", authors: ["A One"], year: "2025", excerpt: "Only an abstract" },
      { title: "Invalid reference", url: "javascript:alert(1)" },
    ],
  } };
  return { id: "task-1", schemaVersion: 1, sessionId: "s", cwd, title: "训练对照", source: "task", mode: "research", status: "waiting_input",
    phase: "unknown", currentAction: "", activeToolNames: [], pendingApprovalIds: [], createdAt: time, updatedAt: time, lastEventSeq: 1,
    autonomy: { phase: "PAUSED", goal: "训练对照", reason: "", cycle: 1, maxCycles: 4, lastResult: { job_id: "search", status: "succeeded", output: JSON.stringify(literature) },
      component: { component: "research", revision: 1, result: { job_id: "previous", status: "succeeded", evaluation: { passed: true, reason: "旧作业" } },
        state: { jobId: "current", source: ".lin/experiments/evaluation.json", updatedAt: time,
          metrics: [{ label: "基线", value: 4, unit: "px" }, { label: "候选", value: 2, unit: "px" }, { label: "耗时", value: 10, unit: "ms" }] } },
    },
  };
}

test("只读取选中项目中未归档的科研会话", () => {
  const task = research("D:\\project\\paper");
  const other = { ...task, id: "other", cwd: "D:/project/paper-other" };
  const alias = { ...task, id: "same-root", cwd: "d:/project/PAPER/" };
  const archived = { ...task, id: "archive", status: "archived" as const };
  assert.deepEqual(samePaperProject([task, other, alias, archived]), []);
  assert.deepEqual(samePaperProject([task, other, alias, archived], task).map(({ id }) => id), ["task-1", "same-root"]);
});

test("已保存的文献候选按 DOI 去重并保留摘要来源", () => {
  const task = research("/project/paper");
  const references = agentReferences([task, task], []);
  assert.equal(references.length, 1);
  assert.equal(references[0]?.id, "doi:10.1234/paper");
  assert.match(references[0]?.source.notes ?? "", /摘要节选/);
  assert.match(references[0]?.source.notes ?? "", /\.lin\/experiments\/search\.json/);
  assert.deepEqual(agentReferences([task], [{ id: "r", title: "Already filed", citation: "DOI 10.1234/paper", notes: "", url: "https://example.org/paper" }]), []);
});

test("指标图共用单位并保留当前作业验收范围", () => {
  const [result, chart] = taskResearchMaterials(research("/project/paper"));
  assert.equal(result?.accepted, false);
  assert.match(result?.content ?? "", /待核对/);
  assert.equal(chart?.visual?.kind, "metrics");
  if (chart?.visual?.kind === "metrics") assert.deepEqual(chart.visual.items.map(({ label }) => label), ["基线", "候选"]);
  const body = "# 引言\n\n## 图表\n";
  const preference = paperMaterialPreference(body, body.length);
  assert.equal(paperMaterialSuggestions([result!, chart!], preference, [])[0]?.kind, "figure");
  assert.equal(paperMaterialSuggestions([result!, chart!], preference, [chart!.id])[0]?.kind, "result");
});

test("稿件检查区分实际引用和代码示例", () => {
  const example = "# 稿件\n\n## 摘要：研究内容\n\n\x60\x60\x60md\n[^ref-example]\n\x60\x60\x60\n";
  assert.deepEqual(academicDraftNotices("", example, []), []);
  assert.deepEqual(academicDraftNotices("稿件", `${example}\n见[^ref-unresolved]\n![](paper-asset:chart)`, []), ["补齐正文中对应不到参考区的引用。", "给已插入的图片补图注。"]);
});
