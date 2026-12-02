// 执行任务看板的议题工作流，跟踪阶段、代理任务和交付物。
// Created on 2026-12-02
// @author: https://github.com/Linmoqian

import type { TaskModelRef } from "../../../services/taskService.ts";
import type { Task } from "../types.ts";
import { runWorkflowAgent } from "./agent.ts";
import { classifyIssues, issuePrompt, makeReport } from "./issueReport.ts";

export const WORKFLOW_ISSUE_LIMIT = 8;
export const WORKFLOW_CONCURRENCY_LIMIT = 4;

export const workflowStages = [
  { id: "collect", title: "收集选中的议题", kind: "script" },
  { id: "classify", title: "按当前状态归类", kind: "script" },
  { id: "plan", title: "制定实施与测试方案", kind: "agent", role: "实施规划" },
  { id: "review", title: "独立审阅实施方案", kind: "agent", role: "独立审阅" },
  { id: "report", title: "汇总审阅结果", kind: "script" },
] as const;

type StageId = (typeof workflowStages)[number]["id"];
type StepStatus = "pending" | "running" | "completed" | "failed" | "cancelled";
type RunStatus = Exclude<StepStatus, "pending"> | "stopping";

export type WorkflowIssue = Pick<Task, "id" | "identifier" | "title" | "status">;

export interface WorkflowItem {
  id: string;
  label: string;
  status: StepStatus;
  taskId?: string;
  detail?: string;
  tokens?: number;
  model?: string;
}

export interface WorkflowArtifact {
  id: string;
  title: string;
  filename: string;
  content: string;
}

export interface WorkflowRun {
  id: string;
  status: RunStatus;
  stages: { id: StageId; status: StepStatus; items: WorkflowItem[] }[];
  concurrency: number;
  model?: string;
  startedAt: string;
  finishedAt?: string;
  artifacts: WorkflowArtifact[];
  error?: string;
  issueCount: number;
}

interface WorkflowInput {
  projectId: string;
  projectName: string;
  cwd: string;
  issues: WorkflowIssue[];
  model?: TaskModelRef;
  concurrency: number;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function createWorkflowRuns(executeAgent: typeof runWorkflowAgent = runWorkflowAgent) {
  const runs = new Map<string, WorkflowRun>();
  const controllers = new Map<string, AbortController>();
  const listeners = new Set<() => void>();

  function publish(projectId: string, run: WorkflowRun) {
    runs.set(projectId, run);
    for (const listener of listeners) listener();
  }

  async function execute(input: WorkflowInput, initial: WorkflowRun, signal: AbortSignal) {
    const current = () => runs.get(input.projectId) ?? initial;
    const update = (patch: Partial<WorkflowRun>) => publish(input.projectId, { ...current(), ...patch });

    function updateStage(id: StageId, transform: (stage: WorkflowRun["stages"][number]) => WorkflowRun["stages"][number]) {
      update({ stages: current().stages.map((stage) => stage.id === id ? transform(stage) : stage) });
    }

    function updateItem(stageId: StageId, id: string, patch: Partial<WorkflowItem>) {
      updateStage(stageId, (stage) => ({
        ...stage,
        items: stage.items.map((item) => item.id === id ? { ...item, ...patch } : item),
      }));
    }

    function script(id: StageId, action: () => string) {
      signal.throwIfAborted();
      updateStage(id, (stage) => ({ ...stage, status: "running" }));
      try {
        updateItem(id, id, { status: "completed", detail: action() });
        updateStage(id, (stage) => ({ ...stage, status: "completed" }));
      } catch (error) {
        updateItem(id, id, { status: "failed", detail: errorMessage(error) });
        updateStage(id, (stage) => ({ ...stage, status: "failed" }));
        throw error;
      }
    }

    async function agentStage(id: "plan" | "review", plans: Map<string, string>) {
      signal.throwIfAborted();
      updateStage(id, (stage) => ({ ...stage, status: "running" }));
      let cursor = 0;
      async function work() {
        while (!signal.aborted && cursor < input.issues.length) {
          const issue = input.issues[cursor++];
          const plan = plans.get(issue.id);
          if (id === "review" && !plan) {
            updateItem(id, issue.id, { status: "cancelled", detail: "实施方案未生成，跳过审阅。" });
            continue;
          }
          updateItem(id, issue.id, { status: "running" });
          try {
            signal.throwIfAborted();
            const result = await executeAgent({
              cwd: input.cwd, model: input.model, signal,
              title: `${id === "plan" ? "实施规划" : "独立审阅"} · ${issue.title}`,
              prompt: issuePrompt(issue, plan),
              onTask: (taskId) => updateItem(id, issue.id, { taskId }),
            });
            signal.throwIfAborted();
            if (id === "plan") plans.set(issue.id, result.text);
            updateItem(id, issue.id, { status: "completed", detail: result.text, tokens: result.tokens, model: result.model });
          } catch (error) {
            const cancelled = signal.aborted && error === signal.reason;
            updateItem(id, issue.id, { status: cancelled ? "cancelled" : "failed", detail: cancelled ? "已停止" : errorMessage(error) });
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(input.issues.length, input.concurrency) }, work));
      updateStage(id, (stage) => ({
        ...stage,
        status: stage.items.some((item) => item.status === "failed") ? "failed"
          : signal.aborted || stage.items.every((item) => item.status === "cancelled") ? "cancelled" : "completed",
      }));
      signal.throwIfAborted();
    }

    const plans = new Map<string, string>();
    let status: RunStatus = "completed";
    let error: string | undefined;
    try {
      script("collect", () => input.issues.map((issue) => `${issue.identifier} ${issue.title}`).join("\n"));
      script("classify", () => classifyIssues(input.issues));
      await agentStage("plan", plans);
      await agentStage("review", plans);
      script("report", () => {
        const artifact = makeReport(input.projectName, input.issues, current());
        update({ artifacts: [artifact] });
        return artifact.title;
      });
      if (current().stages.some((stage) => stage.status === "failed")) {
        status = "failed";
        error = "部分议题未完成。阶段详情和报告保留了已返回的结果。";
      }
    } catch (cause) {
      const failedItem = current().stages.flatMap((stage) => stage.items).find((item) => item.status === "failed");
      status = signal.aborted && !failedItem ? "cancelled" : "failed";
      error = status === "failed" ? failedItem?.detail ?? errorMessage(cause) : undefined;
    } finally {
      const stages = current().stages.map((stage) => ({
        ...stage,
        status: stage.status === "pending" || stage.status === "running" ? "cancelled" as const : stage.status,
        items: stage.items.map((item) => item.status === "pending" ? { ...item, status: "cancelled" as const } : item),
      }));
      controllers.delete(input.projectId);
      update({ status, error, stages, finishedAt: new Date().toISOString() });
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    get: (projectId: string) => runs.get(projectId) ?? null,
    start(input: WorkflowInput) {
      if (controllers.has(input.projectId)) throw new Error("当前项目已有工作流在运行。");
      if (!input.cwd.trim()) throw new Error("请选择本地项目。");
      if (input.issues.length < 1 || input.issues.length > WORKFLOW_ISSUE_LIMIT) {
        throw new Error(`请选择 1 至 ${WORKFLOW_ISSUE_LIMIT} 条议题。`);
      }
      if (!Number.isInteger(input.concurrency) || input.concurrency < 1 || input.concurrency > WORKFLOW_CONCURRENCY_LIMIT) {
        throw new Error(`最大并发数须为 1 至 ${WORKFLOW_CONCURRENCY_LIMIT} 的整数。`);
      }
      const issues = [...new Map(input.issues.map((issue) => [issue.id, { ...issue }])).values()];
      const controller = new AbortController();
      const run: WorkflowRun = {
        id: crypto.randomUUID(), status: "running", startedAt: new Date().toISOString(), artifacts: [],
        concurrency: input.concurrency, model: input.model?.modelId, issueCount: issues.length,
        stages: workflowStages.map((stage) => ({
          id: stage.id, status: "pending",
          items: stage.kind === "script"
            ? [{ id: stage.id, label: "脚本", status: "pending" }]
            : issues.map((issue) => ({ id: issue.id, label: `${issue.identifier} ${issue.title}`, status: "pending" })),
        })),
      };
      controllers.set(input.projectId, controller);
      publish(input.projectId, run);
      void execute({ ...input, issues }, run, controller.signal);
    },
    stop(projectId: string) {
      const controller = controllers.get(projectId);
      const run = runs.get(projectId);
      if (!controller || run?.status !== "running") return;
      controller.abort();
      publish(projectId, { ...run, status: "stopping" });
    },
  };
}

export const workflowRuns = createWorkflowRuns();
