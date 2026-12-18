/* 科研易用性前端回归：审批信任范围、启动轻配置与细分运行态展示。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { ConversationLog } from "../src/features/workbench/components/ConversationLog";
import { ConversationWelcome } from "../src/features/workbench/components/ConversationWelcome";
import { normalizeResearchDraftConfig, type ResearchDraftConfig } from "../src/features/workbench/components/ResearchSetupBar";
import { ResearchActivity } from "../src/features/workbench/components/ResearchActivity";
import type { TaskState } from "../src/services/taskService";

afterEach(cleanup);

test("切片2（前端）：只有服务端给出授权范围后才显示限时限次信任", async () => {
  const onApproval = vi.fn();
  const baseProps = {
    items: [],
    toolCalls: [],
    loading: false,
    streamStatus: "idle" as const,
    approvals: [{ requestId: "req-1", kind: "confirm" as const, title: "执行科研计划", message: "运行实验", status: "pending" as const }],
    streamError: null,
    busyCommand: null,
    hasTask: true,
    showThinking: false,
    onCopy: vi.fn(),
    onFork: vi.fn(),
    onResend: vi.fn(),
    onApproval,
  };
  const view = render(<ConversationLog {...baseProps} research={false} />);
  expect(screen.queryByRole("button", { name: "本次任务信任" })).toBeNull();

  view.rerender(<ConversationLog {...baseProps} research />);
  expect(screen.queryByText("设置本任务信任")).toBeNull();
  view.rerender(<ConversationLog {...baseProps} research approvals={[{ ...baseProps.approvals[0], trustDigest: "digest" }]} />);
  await userEvent.click(screen.getByText("设置本任务信任"));
  expect(screen.getByLabelText("最多允许次数")).toBeTruthy();
  expect(screen.getByLabelText("信任到期")).toBeTruthy();
  expect(onApproval).not.toHaveBeenCalled();
});

test("切片3（前端）：科研欢迎态默认收起轻配置条，展开后可配置目录、预算与研究技能并正确规范化", async () => {
  let latest: ResearchDraftConfig = { cwd: "", decisionBudget: "", skills: "" };
  function Harness() {
    const [config, setConfig] = useState<ResearchDraftConfig>(latest);
    return (
      <ConversationWelcome
        mode="research"
        onModeChange={vi.fn()}
        researchConfig={config}
        onResearchConfigChange={(next) => { latest = next; setConfig(next); }}
      />
    );
  }
  render(<Harness />);
  expect(screen.queryByRole("region", { name: "研究启动参数" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "配置研究参数" }));
  expect(screen.getByRole("region", { name: "研究启动参数" })).toBeTruthy();

  await userEvent.type(screen.getByLabelText("项目目录"), "/lab/exp");
  await userEvent.type(screen.getByLabelText("成本预算"), "25");
  await userEvent.type(screen.getByLabelText("研究技能"), "experimental-design, bio-stats");
  expect(normalizeResearchDraftConfig(latest)).toEqual({
    cwd: "/lab/exp",
    decisionBudget: 25,
    skills: ["experimental-design", "bio-stats"],
  });
});

test("切片4（前端）：科研运行进展细分展示当前子阶段原因与计划步骤摘要", () => {
  const task: TaskState = {
    schemaVersion: 1,
    source: "task",
    activeToolNames: [],
    pendingApprovalIds: [],
    lastEventSeq: 0,
    id: "t-1",
    sessionId: "research-1",
    title: "模型压缩",
    cwd: "/lab/exp",
    status: "running",
    phase: "implementing",
    mode: "research",
    createdAt: "2026-12-17T00:00:00Z",
    updatedAt: "2026-12-17T00:00:10Z",
    currentAction: "实验中",
    autonomy: {
      goal: "压缩模型",
      phase: "WAITING",
      cycle: 2,
      maxCycles: 20,
      reason: "实验运行中，等待完成事件",
      jobId: "job-1",
      plan: {
        reason: "执行压缩基准并发布指标",
        steps: [
          { action: "write_file", path: ".lin/experiments/bench.mjs", content: "" },
          { action: "run_command", program: "node", args: [".lin/experiments/bench.mjs"] },
        ],
      },
    },
  };
  const view = render(<ResearchActivity task={task} />);
  expect(screen.getByText(/执行压缩基准并发布指标/)).toBeTruthy();
  expect(screen.getByText(/2 步/)).toBeTruthy();
  view.rerender(<ResearchActivity task={{ ...task, autonomy: {
    ...task.autonomy!, phase: "PLANNING", cycle: 3, jobId: undefined, reason: "更新目标树，选择下一任务并规划",
  } }} />);
  expect(screen.queryByText(/执行压缩基准并发布指标/)).toBeNull();
});
