// 将人工反馈绑定到当前任务或原科研作业的真实记忆凭据。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { getMemoryContext, memoryPlugin } from "../plugins/memory/index.js";
import { json, type RouteResult } from "../routes.js";
import { apiError, type TaskState } from "./types.js";

export function saveTaskFeedback(state: TaskState, message: unknown): RouteResult {
  const refId = state.mode === "research" ? state.autonomy?.lastResult?.job_id : state.id;
  if (!memoryPlugin.enabled || !state.projectKey || !refId || typeof message !== "string" ||
      !message.trim() || message.length > 2000) return json({ error: apiError("invalid_feedback", "缺少项目回执或有效反馈") }, 400);
  const saved = getMemoryContext().service.feedback(state.projectKey, refId, message.trim());
  return saved ? json({ ok: true }) : json({ error: apiError("missing_receipt", "没有对应的任务经历") }, 404);
}
