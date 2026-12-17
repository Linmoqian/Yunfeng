// 通过工作台既有运行胶囊查看科研决策、预算和回执。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ResearchRuntimeCard } from "../src/features/workbench/components/ResearchRuntimeCard";
import type { TaskState } from "../src/services/taskService";

export const stamp = "2026-12-17T10:00:00.000Z";
export function research(): TaskState {
  return {
    id: "task-a", mode: "research", sessionId: "session-a", createdAt: stamp, updatedAt: stamp, cwd: "/project",
    status: "waiting_input", pendingApprovalIds: [], lastEventSeq: 24,
    runtime: { agentId: "agent-a", runId: "run-a", workflowId: "flow-a", goalId: "goal-a", version: 8, generation: 4, actual: "paused" },
    autonomy: {
      phase: "PAUSED", goal: "检验模型", cycle: 2, maxCycles: 10, reason: "等待新数据",
      decision: {
        selectedId: "held-out", mission: { id: "mission", objective: "检验模型" },
        reason: "独立验证集尚未使用", budget: { spent: 3, limit: 12 },
        nodes: [{ id: "held-out", kind: "execute", objective: "核对独立样本", status: "pending" }],
      },
    },
  } as TaskState;
}

export async function details(task = research()) {
  vi.stubGlobal("matchMedia", () => ({ matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const user = userEvent.setup();
  const view = render(<ResearchRuntimeCard task={task} />);
  await user.click(screen.getByRole("button", { name: "运行详情" }));
  return { user, view };
}
