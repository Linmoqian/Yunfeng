/* 验证工作流可从阶段定位子代理，并读取实际产物。
 * Created on 2026-12-03
 * @author: https://github.com/Linmoqian
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WorkflowRunPanel } from "../src/features/taskboard/workflow/WorkflowRunPanel";
import { workflowRuns, type WorkflowRun } from "../src/features/taskboard/workflow/runner";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("阶段直达指定代理任务，筛选状态后保留可读的汇总产物", { timeout: 10_000 }, async () => {
  const run: WorkflowRun = {
    id: "run-1",
    status: "failed",
    startedAt: "2026-12-03T08:00:00Z",
    issueCount: 2,
    concurrency: 2,
    stages: [
      { id: "plan", status: "completed", items: [
        { id: "issue-1", label: "#18 布置验收", status: "completed", taskId: "agent-plan", detail: "## 方案内容\n\n核对报告", tokens: 29, model: "测试模型" },
        { id: "issue-2", label: "#19 对接设备", status: "completed" },
      ] },
      { id: "review", status: "failed", items: [
        { id: "issue-1", label: "#18 布置验收", status: "failed", detail: "没有可审阅的记录" },
        { id: "issue-2", label: "#19 对接设备", status: "completed", detail: "通过" },
      ] },
    ],
    artifacts: [{ id: "report", title: "汇总报告", filename: "report.md", content: "# 汇总报告\n\n- 保留的审阅结果" }],
  };
  const getRun = vi.spyOn(workflowRuns, "get").mockReturnValue(run);
  const onOpenIssue = vi.fn();
  const onOpenAgentTask = vi.fn();
  const user = userEvent.setup();
  const panel = <WorkflowRunPanel projectId="project" projectName="测试项目" workspacePath="D:/project" issues={[]}
    onOpenBoard={vi.fn()} onOpenIssue={onOpenIssue} onOpenAgentTask={onOpenAgentTask} />;
  const mounted = render(panel);

  await user.click(screen.getByRole("button", { name: "制定实施与测试方案，已完成" }));
  const stages = within(screen.getByRole("list", { name: "工作流阶段详情" }));
  await user.click(stages.getAllByRole("button", { name: "查看代理任务 #18 布置验收" })[0]);
  const matrix = screen.getByRole("table", { name: "子代理状态矩阵" });
  expect(within(matrix).getByRole("button", { name: "实施规划，#18 布置验收，已完成" }).getAttribute("aria-pressed")).toBe("true");

  const inspector = within(screen.getByRole("region", { name: "子代理任务详情" }));
  expect(inspector.getByRole("heading", { name: "方案内容" })).toBeTruthy();
  expect(inspector.getByText("29")).toBeTruthy();
  expect(inspector.getByText("测试模型")).toBeTruthy();
  await user.click(inspector.getByRole("button", { name: "打开代理会话" }));
  await user.click(inspector.getByRole("button", { name: "打开原议题" }));
  expect(onOpenAgentTask).toHaveBeenCalledWith("agent-plan");
  expect(onOpenIssue).toHaveBeenCalledWith("issue-1");

  await user.click(screen.getByRole("button", { name: "失败 1" }));
  expect(within(matrix).queryByRole("rowheader", { name: "#19 对接设备" })).toBeNull();
  expect(inspector.getByText("没有可审阅的记录")).toBeTruthy();
  await user.type(screen.getByRole("searchbox", { name: "搜索工作流议题或任务" }), "#19");
  expect(screen.getByText("没有符合当前筛选的子代理任务。")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "清除筛选" }));
  expect(screen.getByRole("rowheader", { name: "#19 对接设备" })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "失败 1" }));
  await user.type(screen.getByRole("searchbox", { name: "搜索工作流议题或任务" }), "#18");
  await user.click(screen.getByRole("button", { name: "独立审阅，#18 布置验收，失败" }));
  mounted.unmount();
  const returned = render(panel);
  expect(screen.getByRole("tab", { name: "子代理", selected: true })).toBeTruthy();
  expect((screen.getByRole("searchbox", { name: "搜索工作流议题或任务" }) as HTMLInputElement).value).toBe("#18");
  expect(screen.getByRole("button", { name: "失败 1" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("button", { name: "独立审阅，#18 布置验收，失败" }).getAttribute("aria-pressed")).toBe("true");

  await user.click(screen.getByRole("tab", { name: /产物/ }));
  expect(screen.getByRole("heading", { name: "汇总报告" })).toBeTruthy();
  expect(screen.getByText("保留的审阅结果")).toBeTruthy();
  expect(screen.getByRole("button", { name: "下载 Markdown" })).toBeTruthy();

  getRun.mockReturnValue({ ...run, id: "run-2" });
  returned.rerender(<WorkflowRunPanel {...panel.props} />);
  expect(screen.getByRole("tab", { name: "阶段", selected: true })).toBeTruthy();
});
