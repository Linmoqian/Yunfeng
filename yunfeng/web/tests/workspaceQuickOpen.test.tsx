/* 快速打开的键盘导航与人工处理队列回归。
 * Created on 2026-12-03
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { WorkspaceQuickOpen, type QuickOpenFilter } from "../src/features/workbench/components/WorkspaceQuickOpen";
import { WorkbenchTaskQueue } from "../src/features/workbench/components/WorkbenchTaskQueue";
import type { TaskSummary } from "../src/features/workbench/taskPresentation";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
const readComputedStyle = window.getComputedStyle.bind(window);
vi.spyOn(window, "getComputedStyle").mockImplementation((element) => readComputedStyle(element));
afterEach(cleanup);

const ready: TaskSummary = { id: "ready", sessionId: "1", title: "核对参数", projectName: "星图", section: "waiting", statusLabel: "等待继续", currentAction: "", updatedAt: "2026-12-03T10:00:00Z", isLegacy: false, status: "waiting_input", phase: "planning", cwd: "/chart" };
const review: TaskSummary = { ...ready, id: "review", sessionId: "2", title: "审核差异", section: "waiting_approval", statusLabel: "等待审批", status: "waiting_approval" };
const running: TaskSummary = { ...ready, id: "running", sessionId: "3", title: "运行验收", section: "running", statusLabel: "正在进行", status: "running" };

test("用项目和会话名搜索，方向键选择后只打开匹配的真实会话", async () => {
  const user = userEvent.setup();
  const openTask = vi.fn();
  const close = vi.fn();
  render(<WorkspaceQuickOpen open filter="all" onFilter={vi.fn()} tasks={[ready, review, running]}
    onOpenTask={openTask} onClose={close} commands={[]} />);
  const input = await screen.findByRole("combobox");
  await user.type(input, "星图 ");
  await user.keyboard("{ArrowDown}{Enter}");
  expect(openTask).toHaveBeenCalledExactlyOnceWith(running);
  expect(close).toHaveBeenCalledOnce();
  await user.clear(input);
  await user.type(input, "chart 核对{Enter}");
  expect(openTask).toHaveBeenLastCalledWith(ready);
});

test("待处理入口排除普通等待，从弹窗退出恢复原焦点", async () => {
  const user = userEvent.setup();
  const openTask = vi.fn();
  function Workspace() {
    const [open, setOpen] = useState(false);
    const [filter, setFilter] = useState<QuickOpenFilter>("attention");
    return <>
      <button onClick={() => setOpen(true)}>快速打开</button>
      <WorkbenchTaskQueue tasks={[ready, review, running]} onOpen={openTask} onBrowse={vi.fn()} />
      <WorkspaceQuickOpen open={open} filter={filter} onFilter={setFilter} tasks={[ready, review, running]}
        onOpenTask={openTask} onClose={() => setOpen(false)} commands={[]} />
    </>;
  }
  render(<Workspace />);
  const trigger = screen.getByRole("button", { name: "快速打开" });
  expect(within(screen.getByRole("region", { name: "待处理" })).getByText(review.title)).toBeTruthy();
  expect(within(screen.getByRole("region", { name: "最近任务" })).getByText(ready.title)).toBeTruthy();
  await user.click(trigger);
  expect(await screen.findAllByRole("option")).toHaveLength(1);
  expect(screen.getByRole("option", { name: /审核差异/ })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox")));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger);
  expect(openTask).not.toHaveBeenCalled();
});
