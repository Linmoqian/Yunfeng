// 只用同一份报告和已确认的阈值核对科研目标。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { projectPath, readProjectText } from "./project.js";
import { record, text } from "./values.js";

interface Metric { key: string; operator: ">=" | "<=" | "=="; value: number }
interface Reduction { baseline: string; key: string; minimumPercent: number }
export interface Acceptance { input: string; report: string; metrics: Metric[]; output?: string; reduction?: Reduction }
interface Check extends Metric { actual?: number; gap?: number }
export interface Assessment {
  status: "met" | "partial" | "unmet" | "unknown" | "expired";
  candidateId?: string;
  reportSha256?: string;
  inputSha256?: string;
  baselineSha256?: string;
  outputSha256?: string;
  checks: Check[];
  reason?: string;
}

export class AcceptanceError extends Error {}

function fields(value: unknown, allowed: string[]) {
  const data = record(value);
  if (Object.keys(data).some(k => !allowed.includes(k))) throw Error("包含未支持的验收条件");
  return data;
}

function metric(row: unknown): Metric {
  const { key, operator, value } = fields(row, ["key", "operator", "value"]);
  if (operator !== ">=" && operator !== "<=" && operator !== "==") throw Error("多指标条件需要 >=、<= 或 ==");
  if (typeof value !== "number" || !Number.isFinite(value)) throw Error("验收阈值无效");
  return { key: text(key, 120), operator, value };
}

function parseReduction(raw: unknown): Reduction | undefined {
  if (raw === undefined) return;
  const { key, baseline, minimumPercent } = fields(raw, ["key", "baseline", "minimumPercent"]);
  if (typeof minimumPercent !== "number" || !(minimumPercent > 0 && minimumPercent <= 100)) throw Error("请确认降幅百分比");
  return { key: text(key, 120), baseline: text(baseline, 500), minimumPercent };
}

export async function acceptanceFor(cwd: string, value: unknown): Promise<Acceptance | undefined> {
  if (value === undefined) return;
  try { return await validate(cwd, value); }
  catch (error) { throw new AcceptanceError(error instanceof Error ? error.message : "验收条件无效"); }
}

async function validate(cwd: string, value: unknown) {
  const spec = fields(value, ["input", "report", "metrics", "output", "reduction"]);
  const input = text(spec.input, 500), report = text(spec.report, 500);
  if (!Array.isArray(spec.metrics) || !spec.metrics.length || spec.metrics.length > 8) throw Error("请确认一至八项指标");
  const metrics = spec.metrics.map(metric);
  const output = spec.output === undefined ? undefined : text(spec.output, 500);
  const reduction = parseReduction(spec.reduction);
  const parts = [input, report, output, reduction?.baseline].filter((p): p is string => !!p);
  const files = await Promise.all(parts.map(p => projectPath(cwd, p)));
  const unique = new Set(files.map(p => process.platform === "win32" ? p.toLowerCase() : p));
  if (unique.size !== files.length) throw Error("输入、基线、报告和输出必须独立保存");
  return { input, report, metrics, reduction, output };
}

function measure(rule: Metric, data: Record<string, unknown>): Check {
  const actual = data[rule.key];
  if (typeof actual !== "number" || !Number.isFinite(actual)) return rule;
  const delta = actual - rule.value;
  const gap = { ">=": Math.max(0, -delta), "<=": Math.max(0, delta), "==": Math.abs(delta) };
  return { ...rule, actual, gap: gap[rule.operator] };
}

function status(checks: Check[]) {
  if (checks.some(item => item.actual === undefined)) return "unknown";
  const passed = checks.filter(item => item.gap === 0).length;
  if (passed === checks.length) return "met";
  return passed ? "partial" : "unmet";
}

export async function fileHash(cwd: string, path: string) {
  const absolute = await projectPath(cwd, path);
  if (!(await stat(absolute)).isFile()) throw Error("验收对象需要普通文件");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(absolute)) hash.update(chunk);
  return hash.digest("hex");
}

interface Baseline {
  hash: string;
  input: unknown;
  value: unknown;
}

async function readBaseline(cwd: string, rule?: Reduction): Promise<Baseline | undefined> {
  if (!rule) return;
  const source = await readProjectText(cwd, rule.baseline);
  const data = record(JSON.parse(source));
  return { hash: createHash("sha256").update(source).digest("hex"), input: data.inputSha256, value: data[rule.key] };
}

function compareBaseline(rule: Reduction, before: unknown, after: unknown) {
  const check: Metric = { key: rule.key + " 降幅 (%)", operator: ">=", value: rule.minimumPercent };
  const change = typeof before === "number" && before > 0 && typeof after === "number" && after >= 0
    ? (before - after) * 100 / before : undefined;
  return measure(check, { [check.key]: change });
}

async function evaluateCandidate(cwd: string, spec: Acceptance, proof: Assessment, base?: Baseline): Promise<Assessment> {
  const source = await readProjectText(cwd, spec.report);
  const data = record(JSON.parse(source));
  proof.reportSha256 = createHash("sha256").update(source).digest("hex");
  proof.candidateId = text(data.candidateId, 120);
  if (data.inputSha256 !== proof.inputSha256) {
    return { ...proof, status: "expired", reason: "报告对应的输入版本不一致" };
  }
  const checks = spec.metrics.map(rule => measure(rule, data));
  if (base && spec.reduction) checks.push(compareBaseline(spec.reduction, base.value, data[spec.reduction.key]));
  if (spec.output) {
    proof.outputSha256 = await fileHash(cwd, spec.output);
    const same = Number(proof.outputSha256 === proof.inputSha256);
    checks.push({ key: "输出字节一致", operator: "==", value: 1, actual: same, gap: 1 - same });
  }
  return { ...proof, status: status(checks), checks };
}

export async function assess(cwd: string, spec: Acceptance, prior?: Assessment): Promise<Assessment> {
  const proof: Assessment = { status: "unknown", checks: spec.metrics };
  try {
    proof.inputSha256 = await fileHash(cwd, spec.input);
    if (prior?.inputSha256 === proof.inputSha256) proof.baselineSha256 = prior.baselineSha256;
    const base = await readBaseline(cwd, spec.reduction);
    if (base) {
      if (base.input !== proof.inputSha256 || (proof.baselineSha256 && proof.baselineSha256 !== base.hash)) {
        return { ...proof, status: "expired", reason: "基线或其输入已经变化，请重新核验" };
      }
      proof.baselineSha256 = base.hash;
    }
    return await evaluateCandidate(cwd, spec, proof, base);
  } catch {
    return { ...proof, reason: "等待可独立核对的输入、基线和候选交付" };
  }
}

/** 反思可能跨进程。最终确认必须仍能复验原候选和原始输入。 */
export async function proofCurrent(cwd: string, tree?: import("./decision/types.js").DecisionState) {
  if (!tree?.acceptance) return true;
  const current = await assess(cwd, tree.acceptance);
  const original = tree.assessment;
  return current.status === "met" && original?.status === "met" && current.reportSha256 === original.reportSha256
    && current.inputSha256 === original.inputSha256 && current.baselineSha256 === original.baselineSha256;
}
