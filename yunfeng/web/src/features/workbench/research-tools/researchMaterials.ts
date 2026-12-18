/* 从同一项目的科研检查点整理可收纳的文献、结果、图表和目标关系图。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import type { ResearchComponentSnapshot, ResearchResult } from "../../../services/researchComponent";
import type { TaskState } from "../../../services/taskService";
import type { Reference } from "./model";

export const RESEARCH_MATERIAL_MIME = "application/x-yunfeng-research-material";

export interface AgentReferenceCandidate {
  id: string;
  title: string;
  detail: string;
  source: Omit<Reference, "id">;
}

export type ResearchVisual =
  | { kind: "metrics"; unit: string; items: { label: string; value: number }[] }
  | { kind: "goals"; root: string; nodes: { id: string; parent: string; title: string }[] };

export interface ResearchMaterialCandidate {
  id: string;
  title: string;
  detail: string;
  kind: "result" | "figure" | "architecture";
  content: string;
  accepted: boolean;
  thumbnail?: string;
  visual?: ResearchVisual;
}

export function samePaperProject(tasks: readonly TaskState[], anchor?: TaskState): TaskState[] {
  if (!anchor?.cwd) return [];
  const normalize = (cwd: string) => /^[a-z]:[\\/]/i.test(cwd)
    ? cwd.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()
    : cwd.replace(/\/+$/, "");
  return tasks.filter((task) => task.mode === "research" && task.status !== "archived" && normalize(task.cwd) === normalize(anchor.cwd));
}

function reportMaterial(task: TaskState, snapshot: ResearchComponentSnapshot): ResearchMaterialCandidate[] {
  const state = snapshot.state;
  const metrics = state.metrics.filter((metric) => Number.isFinite(metric.value));
  const evaluation = snapshot.result?.job_id === state.jobId ? snapshot.result.evaluation : undefined;
  const verdict = evaluation ? evaluation.passed ? "节点验收通过" : "节点验收未通过" : "待核对";
  const detail = `${task.title} · ${verdict}`;
  const title = `${task.title} · 实验结果`;
  const id = `${task.id}:${state.jobId}:${snapshot.revision}`;
  const content = [task.title, `任务 ${task.id} · 作业 ${state.jobId} · 报告版本 ${snapshot.revision}`, `来源 ${state.source}`,
    `记录时间 ${state.updatedAt}`, `${verdict}${evaluation?.reason ? ` · ${evaluation.reason}` : ""}`,
    state.conclusion?.summary, ...metrics.map((metric) => `${metric.label}：${metric.value}${metric.unit ? ` ${metric.unit}` : ""}`),
    state.conclusion?.details].filter(Boolean).join("\n").slice(0, 14000);
  const base = { detail, content, accepted: evaluation?.passed === true };
  const candidates: ResearchMaterialCandidate[] = [{ ...base, id: `${id}:result`, title, kind: "result" }];
  // 单位相同才使用同一坐标轴。没有明确单位的指标各自留在结果摘录。
  const units = new Set(metrics.map((metric) => metric.unit).filter(Boolean));
  for (const unit of units) {
    const items = metrics.filter((metric) => metric.unit === unit).slice(0, 6);
    if (unit && items.length >= 2) {
      candidates.push({ ...base, title: `${task.title} · 指标图（${unit}）`, id: `${id}:figure:${unit}`, kind: "figure", visual: { kind: "metrics", unit, items } });
      break;
    }
  }
  return candidates;
}

export function taskResearchMaterials(task: TaskState): ResearchMaterialCandidate[] {
  const state = task.autonomy;
  if (task.mode !== "research" || !state || task.status === "archived") return [];
  const tree = state.decision;
  const reports = [state.component, ...(tree?.nodes ?? []).map((node) => node.report)];
  const results = reports.flatMap((report) => report && (report.state.conclusion || report.state.metrics.length) ? reportMaterial(task, report) : []);
  const nodes = tree?.nodes.slice(0, 12).map((node) => ({ id: node.id, parent: node.parent, title: node.presentation?.title || node.objective }));
  if (tree && nodes?.length) {
    const root = tree.mission.presentation?.title || tree.mission.objective;
    results.push({ id: `${task.id}:tree:${task.lastEventSeq}`, title: `${task.title} · 科研目标关系图`, kind: "architecture",
      detail: `${task.title} · 目标树快照`, accepted: false, visual: { kind: "goals", root, nodes },
      content: [`任务 ${task.id} · 检查点 ${task.lastEventSeq}`, root, ...nodes.map((node) => `${node.parent} → ${node.id} ${node.title}`)].join("\n") });
  }
  return [...new Map(results.map((material) => [material.id, material])).values()];
}

export function paperMaterialPreference(body: string, caret: number): ResearchMaterialCandidate["kind"] {
  const headings = [...body.slice(0, caret).matchAll(/^#{1,6}\s+(.+)$/gm)];
  const currentHeading = headings.at(-1)?.[1] ?? "";
  return /方法|系统|架构|method|system|architecture/i.test(currentHeading) ? "architecture"
    : /图|figure|chart/i.test(currentHeading) ? "figure" : "result";
}

export function paperMaterialSuggestions(materials: ResearchMaterialCandidate[], preferred: ResearchMaterialCandidate["kind"], alreadyFiled: string[]): ResearchMaterialCandidate[] {
  const score = (item: ResearchMaterialCandidate) => Number(item.kind === preferred) * 2 + Number(item.accepted);
  return materials.filter((item) => !alreadyFiled.includes(item.id)).sort((a, b) => score(b) - score(a)).slice(0, 3);
}

type Row = Record<string, unknown>;

function object(value: unknown): Row {
  return typeof value === "object" && value !== null ? value as Row : {};
}

function field(value: unknown, max: number): string {
  return typeof value === "string" ? value.replaceAll("\0", "").trim().slice(0, max) : "";
}

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function sourcesFromResult(result?: ResearchResult): Row[] {
  if (!result?.output || result.status !== "succeeded") return [];
  return result.output.split("\n").flatMap((line) => {
    if (!line.startsWith("{")) return [];
    try {
      const record = object(JSON.parse(line));
      const data = object(record.data);
      if (record.domain !== "literature" || record.available !== true || data.schemaVersion !== 1
        || !/^\.lin\/experiments\/[\w/-]+\.json$/.test(field(record.path, 200)) || !Array.isArray(data.sources)) return [];
      return data.sources.slice(0, 6).map((source) => ({ ...object(source), report: record.path, retrievedAt: data.retrievedAt }));
    } catch { return []; }
  });
}

export function referenceIdentity(url: string, citation = ""): string {
  const doi = /\b10\.\d{4,9}\/[\w./;()+:-]+/i.exec(`${url} ${citation}`)?.[0];
  return doi ? `doi:${doi.replace(/[.;)]+$/, "").toLowerCase()}` : url.replace(/\/$/, "");
}

export function agentReferences(tasks: readonly TaskState[], filed: readonly Reference[]): AgentReferenceCandidate[] {
  const known = new Set(filed.filter((item) => item.url).map((item) => referenceIdentity(item.url, item.citation)));
  const candidates: AgentReferenceCandidate[] = [];
  for (const task of tasks) {
    const state = task.autonomy;
    const results = [state?.result, state?.lastResult, state?.component?.result,
      ...(state?.decision?.nodes ?? []).flatMap((node) => [node.report?.result, node.result])];
    for (const row of results.flatMap(sourcesFromResult)) {
      const url = httpUrl(row.url);
      const title = field(row.title, 200);
      if (!url || !title) continue;
      const doi = field(row.doi, 250);
      const id = referenceIdentity(url, doi);
      if (known.has(id)) continue;
      known.add(id);
      const year = /^\d{4}$/.test(field(row.year, 4)) ? field(row.year, 4) : "";
      const authors = Array.isArray(row.authors) ? row.authors.slice(0, 12).map((name) => field(name, 72)).filter(Boolean) : [];
      const excerpt = field(row.excerpt, 1000);
      const date = field(row.retrievedAt, 30);
      const citation = [...authors, year ? `索引年份 ${year}` : "", doi ? `DOI ${doi}` : ""].filter(Boolean).join(" · ");
      const notes = [`Agent 检索候选 · ${task.title}`, `检索回执 ${field(row.report, 200)}`, date, excerpt ? `摘要节选\n${excerpt}` : "索引未提供摘要，全文待核对。"].filter(Boolean).join("\n");
      candidates.push({ id, title, detail: [year, excerpt ? "摘要索引" : "书目索引"].filter(Boolean).join(" · "), source: { title, url, citation, notes } });
      if (candidates.length === 18) return candidates;
    }
  }
  return candidates;
}
