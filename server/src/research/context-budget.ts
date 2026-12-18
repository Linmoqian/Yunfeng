/* 根据模型窗口约束单个科研阶段的输入，只收窄明确可选的历史。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { DecisionBlocked } from "./decision/engine.js";
import type { Reasoner } from "./reasoner.js";

interface ModelLimits { contextWindow: number; maxTokens: number }
interface InputBudget { limit: number; compactAt: number; compactTo: number }
interface OmittedContext { memory?: number; previous?: true; reflections?: number }

const protocolReserve = 1024;
// SDK 没有统一的预请求模型 tokenizer，用实际 UTF-8 字节数保守估算文本 token。
const estimate = (text: string) => Buffer.byteLength(text, "utf8");
const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export function researchInputBudget(model: ModelLimits, systemPrompt: string): InputBudget {
  if (!Number.isSafeInteger(model.contextWindow) || !Number.isSafeInteger(model.maxTokens) || model.maxTokens <= 0) {
    throw new DecisionBlocked("科研模型没有可用的上下文或输出上限，请更换模型");
  }
  const available = model.contextWindow - model.maxTokens - protocolReserve;
  const system = estimate(systemPrompt);
  if (available <= system) throw new DecisionBlocked("科研阶段指令与选中技能超过模型输入窗口，请减少技能或更换模型");
  return { limit: available - system, compactAt: Math.floor(available * 0.75) - system, compactTo: Math.floor(available * 0.60) - system };
}

export function boundedResearchPrompt(phase: Parameters<Reasoner>[0], context: unknown, budget: InputBudget): string {
  let prompt = JSON.stringify({ phase, context });
  if (estimate(prompt) <= budget.compactAt) return prompt;

  const original = object(context);
  if ((phase === "decide" || phase === "plan") && original) {
    const projection = { ...original };
    const omitted: OmittedContext = {};
    const encode = () => JSON.stringify({ phase, context: projection, omitted });
    const state = object(original.state);
    if (state && Array.isArray(state.memory) && state.memory.length) {
      const memory = [...state.memory];
      projection.state = { ...state, memory };
      // 记忆已按来源和范围筛选，优先保留调用方排列在前的记录。
      while (memory.length && estimate(prompt) > budget.compactTo) {
        memory.pop();
        omitted.memory = state.memory.length - memory.length;
        prompt = encode();
      }
    }
    if (estimate(prompt) > budget.compactTo && projection.previous !== undefined) {
      delete projection.previous;
      omitted.previous = true;
      prompt = encode();
    }
    const tree = object(original.tree);
    if (estimate(prompt) > budget.compactTo && tree && Array.isArray(tree.nodes)) {
      let removed = 0;
      const nodes = tree.nodes.map((value: unknown) => {
        const node = object(value);
        if (!node || node.id === tree.selectedId || (node.status !== "succeeded" && node.status !== "blocked") || node.reflection === undefined) return value;
        // 保留节点、状态、尝试次数、报告和实测结果，只移除已闭合节点的模型反思。
        const { reflection: _reflection, ...metadata } = node;
        removed += 1;
        return metadata;
      });
      if (removed) {
        projection.tree = { ...tree, nodes };
        omitted.reflections = removed;
        prompt = encode();
      }
    }
  }

  if (estimate(prompt) > budget.limit) throw new DecisionBlocked("科研本轮必需上下文超过模型输入窗口，请缩小目标范围或更换模型");
  return prompt;
}

export function assertResearchRetryFits(prompt: string, messages: readonly { role: string }[], budget: InputBudget): void {
  const history = JSON.stringify(messages.filter((message) => message.role !== "system"));
  if (estimate(prompt) + estimate(history) > budget.limit) {
    throw new DecisionBlocked("科研纠错请求超过模型输入窗口，本轮暂停，请缩小目标范围或更换模型");
  }
}
