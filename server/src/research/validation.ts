/* 校验模型提交的计划和反思，未知形状不会进入执行器。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import type { Condition, Learning, Plan, Step } from "./types.js";
import { parseResearchPatch } from "./components.js";
import { record, text } from "./values.js";
import { horizonDomains, type HorizonDomain } from "./horizon.js";
export { record, text } from "./values.js";
export function step(value: unknown): Step {
  const item = record(value);
  const only = (keys: string[]) => { if (Object.keys(item).some((k) => !keys.includes(k))) throw new Error("工具步骤包含未知字段"); };
  if (item.action === "hardware") {
    only(["action","id","digest"]);
    if (typeof item.id !== "string" || !/^[a-zA-Z0-9_-]{1,96}$/.test(item.id)
      || typeof item.digest !== "string" || !/^[a-f0-9]{64}$/.test(item.digest)) throw Error("硬件清单编号或摘要无效");
    return {action:"hardware",id:item.id,digest:item.digest};
  }
  if (item.action === "read_horizon") {
    only(["action", "domain", "query", "path"]);
    if (!horizonDomains.includes(item.domain as HorizonDomain)) throw new Error("视界类型无效");
    if (item.query !== undefined || item.path !== undefined) {
      const query = text(item.query, 300), path = text(item.path, 500);
      if (item.domain !== "literature" || /[\x00-\x1f]/.test(query) || !/^\.lin\/experiments\/[\w/-]+\.json$/.test(path)) throw new Error("文献检索需要公开查询与实验目录内 JSON 报告路径");
      return { action: "read_horizon", domain: "literature", query, path };
    }
    return { action: "read_horizon", domain: item.domain as HorizonDomain };
  }
  if (item.action === "read_file") {
    only(["action", "path", "start_line", "line_count"]);
    const start = item.start_line ?? 1, count = item.line_count ?? 200;
    if (!Number.isSafeInteger(start) || Number(start) < 1 || Number(start) > 65537 || !Number.isSafeInteger(count) || Number(count) < 1 || Number(count) > 1000) throw new Error("读取行范围无效");
    return { action: "read_file", path: text(item.path, 500), start_line: Number(start), line_count: Number(count) };
  }
  if (item.action === "patch_file") {
    only(["action", "path", "old_text", "new_text"]);
    if (typeof item.old_text !== "string" || !item.old_text || typeof item.new_text !== "string" || [item.old_text, item.new_text].some((s) => Buffer.byteLength(s) > 65536)) throw new Error("精确修改文本无效或超过上限");
    return { action: "patch_file", path: text(item.path, 500), old_text: item.old_text, new_text: item.new_text };
  }
  if (item.action === "focus_component") {
    if (item.component !== "research-graph" || Object.keys(item).some((key) => !["action", "component", "target"].includes(key))) throw new Error("仅允许聚焦当前科研关系图");
    return { action: "focus_component", component: "research-graph", target: text(item.target ?? "current", 100) };
  }
  if (item.action === "update_component") {
    if (item.component !== "research" || Object.keys(item).some((key) => !["action", "component", "patch"].includes(key))) throw new Error("仅允许更新当前科研组件");
    return { action: "update_component", component: "research", patch: parseResearchPatch(item.patch) };
  }
  if (item.action === "write_file") {
    only(["action", "path", "content"]);
    if (typeof item.content !== "string") throw new Error("write_file.content 必须是文本字符串，JSON 对象须先序列化");
    if (Buffer.byteLength(item.content, "utf8") > 65536) throw new Error("文件内容超过 64 KiB 限制");
    return { action: "write_file", path: text(item.path, 500), content: item.content };
  }
  if (item.action === "run_command" && Array.isArray(item.args) && item.args.length <= 32 && item.args.every((arg) => typeof arg === "string" && arg.length <= 2000 && !arg.includes("\0"))) {
    only(["action", "program", "args"]);
    return { action: "run_command", program: text(item.program, 500), args: item.args as string[] };
  }
  throw new Error("计划仅支持有界读取、精确修改、无 shell 命令和已注册视界操作");
}
export function condition(value: unknown): Condition {
  const item = record(value);
  const path = text(item.path, 500);
  if (item.kind === "file_exists") return { kind: "file_exists", path };
  if (item.kind === "metric" && [">", ">=", "<", "<=", "=="].includes(String(item.operator)) && typeof item.value === "number" && Number.isFinite(item.value)) {
    return { kind: "metric", path, key: text(item.key, 200), operator: item.operator as ">" | ">=" | "<" | "<=" | "==", value: item.value };
  }
  throw new Error("验收条件必须引用真实文件或 JSON 数值指标");
}
export function parsePlan(value: unknown): Plan {
  const item = record(value);
  if (!["act", "wait", "complete"].includes(String(item.decision)) || !Array.isArray(item.steps) || item.steps.length > 8) throw new Error("计划结构无效");
  const steps = item.steps.map(step);
  if (item.decision === "act" && !steps.length) throw new Error("执行计划必须包含步骤");
  if (item.decision !== "act" && steps.length) throw new Error("等待或完成决定不能包含副作用步骤");
  const success = item.success_condition === undefined ? undefined : condition(item.success_condition);
  if (item.decision !== "wait" && !success) throw new Error("计划缺少可核验的验收条件");
  const paths = item.observe_paths;
  if (paths !== undefined && (!Array.isArray(paths) || paths.length > 8)) throw new Error("观察路径无效");
  return { decision: item.decision as Plan["decision"], reason: text(item.reason), steps, ...(success ? { success_condition: success } : {}), ...(paths ? { observe_paths: (paths as unknown[]).map((p) => text(p, 500)) } : {}) };
}
function proposal(raw: unknown) {
  const value = record(raw);
  const cost = value.cost;
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost <= 0) throw Error("后续目标缺少有效估计成本");
  return { objective: text(value.objective, 400), value: text(value.value, 200), cost, condition: condition(value.condition) };
}
export function parseLearning(value: unknown, discover = false): Learning {
  const item = record(value);
  if (!Array.isArray(item.knowledge_update) || item.knowledge_update.length > 8) throw new Error("知识更新无效");
  const next = discover && item.next_goal != null ? proposal(item.next_goal) : undefined;
  return { ...(next ? { next_goal: next } : {}), summary: text(item.summary), next_question: typeof item.next_question === "string" ? item.next_question.slice(0, 2000) : "", knowledge_update: item.knowledge_update.map((entry) => {
    const row = record(entry); return { key: text(row.key, 200), value: text(row.value, 2000) };
  }) };
}
