/* 移动端首屏、任务、工具与数据边界验收
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { render, within, screen, cleanup, fireEvent, waitFor, renderHook, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DemoComputer } from "./demo/computers";
import { useTask } from "./hooks/useTask";
import { useTasks } from "./hooks/useTasks";
import { GatewayClient, saveGatewaySettings } from "./lib/gateway";
import type { SessionMessage, TaskStreamEvent } from "./lib/types";
import App from "./App";
// 预加载按需分包，隔离首次编译 Markdown 模块对交互断言计时的影响。
import "./components/ChatPanel";

HTMLElement.prototype.scrollTo = vi.fn();
Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("首屏明确选择演示后，审批和新建联动，不访问网络", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  render(<App />);
  expect(screen.queryByText("演示数据")).toBeNull();
  await user.click(screen.getByText("体验演示"));
  await screen.findByText("同意");
  const menu = await screen.findByTitle("打开侧栏");
  expect(screen.getByRole("main").textContent).toContain("调整移动端布局");
  await user.click(menu);
  expect(screen.getByRole("heading", { name: "设备" })).toBeTruthy();
  await user.click(screen.getByTitle("收起侧栏"));
  await user.click(await screen.findByText("同意"));
  await screen.findByText("已确认，布局调整完成。");
  await user.click(screen.getByTitle("打开侧栏"));
  await user.click(screen.getByText("新会话"));
  await user.type(screen.getByRole("textbox"), "整理会议记录");
  await user.click(screen.getByTitle("发送"));
  await screen.findByText(/已收到你的任务/);
  expect(fetch).not.toHaveBeenCalled();
});

it("仅从左边缘横滑打开侧栏，收起后保留当前输入和审批", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByText("体验演示"));
  await screen.findByText("同意");
  const main = screen.getByRole("main");
  await user.type(screen.getByLabelText("消息"), "继续这段对话");
  function swipe(from: number, to: number, dy = 0) {
    const end = { clientX: to, clientY: 200 + dy };
    fireEvent.touchStart(main, { touches: [{ clientX: from, clientY: 200 }] });
    fireEvent.touchMove(main, { touches: [end] });
    fireEvent.touchEnd(main, { changedTouches: [end] });
  }
  swipe(80, 200);
  swipe(7, 80, 180);
  expect(screen.queryByTitle("收起侧栏")).toBeNull();
  swipe(7, 215);
  expect(screen.getByTitle("收起侧栏")).toBeTruthy();
  swipe(315, 120);
  expect(screen.queryByTitle("收起侧栏")).toBeNull();
  expect(screen.getByDisplayValue("继续这段对话")).toBeTruthy();
  expect(screen.getByText("同意")).toBeTruthy();
});

it("两台演示电脑分别保留终端记录，可逐级预览和返回", async () => {
  const user = userEvent.setup();
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  render(<App />);
  await user.click(screen.getByText("体验演示"));
  await user.click(await screen.findByTitle("文件"));
  await user.click(screen.getByText("docs"));
  await user.click(screen.getByText("guide.md"));
  expect(screen.getByText(/在项目列表中打开任务/)).toBeTruthy();
  for (let i = 0; i < 3; i++) await user.click(screen.getByTitle("返回"));
  await user.click(await screen.findByTitle("更多输入选项"));
  await user.click(screen.getByText("终端"));
  await user.type(screen.getByLabelText("命令"), "ls{Enter}");
  expect(screen.getByText(/README.md/)).toBeTruthy();
  await user.click(screen.getByText("终端 2"));
  expect(screen.queryByText(/README.md/)).toBeNull();
  await user.click(screen.getByTitle("返回"));
  await user.click(screen.getByTitle("打开侧栏"));
  await user.click(screen.getByTitle("选择电脑"));
  await user.click(screen.getByText("设计工作站"));
  await screen.findByTitle("更多输入选项");
  await screen.findByText("制作封面");
  expect(screen.queryByText("调整移动端布局")).toBeNull();
  await user.click(await screen.findByTitle("更多输入选项"));
  await user.click(screen.getByText("终端"));
  expect(screen.queryByText(/README.md/)).toBeNull();
  expect(network).not.toHaveBeenCalled();
});

it("搜索后从看板返回原视图，草稿按任务隔离", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByText("体验演示"));
  await user.click(await screen.findByTitle("打开侧栏"));
  await user.click(screen.getByTitle("项目选项"));
  await user.click(screen.getByText("搜索"));
  const query = screen.getByLabelText("搜索任务");
  await user.type(query, "移动端");
  await screen.findByText("调整移动端布局", { selector: ".row-title" });
  await waitFor(() => expect(screen.queryByText("检查任务事件流")).toBeNull());
  await user.click(screen.getByRole("button", { name: "看板" }));
  await user.click(screen.getByText("调整移动端布局", { selector: ".board-card-title" }));
  await user.type(await screen.findByLabelText("消息"), "草稿 A");
  await user.click(screen.getByTitle("打开侧栏"));
  expect(screen.getByDisplayValue("移动端")).toBeTruthy();
  await user.click(screen.getByTitle("关闭搜索"));
  await user.click(await screen.findByText("补充接入说明"));
  expect(screen.queryByDisplayValue("草稿 A")).toBeNull();
  await user.click(screen.getByTitle("打开侧栏"));
  await user.click(screen.getByText("调整移动端布局", { selector: ".row-title" }));
  expect(screen.getByDisplayValue("草稿 A")).toBeTruthy();
});

it("从侧栏进入团队，分配任务后看板和会话保持同步", async () => {
  const user = userEvent.setup();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  render(<App />);
  await user.click(screen.getByText("体验演示"));
  await user.type(await screen.findByLabelText("消息"), "保留原草稿");
  await user.click(screen.getByTitle("打开侧栏"));
  await user.click(screen.getByRole("button", { name: "团队" }));
  const panel = within(screen.getByRole("region", { name: "看板与团队" }));
  expect(panel.getByRole("heading", { name: "团队成员" })).toBeTruthy();
  expect(panel.getByText("演示数据 · 办公电脑")).toBeTruthy();
  const owner = panel.getByLabelText("调整移动端布局的负责人");
  await user.selectOptions(owner, "测试助手");
  const member = panel.getByRole("group", { name: "测试助手" });
  expect(within(member).getByText("调整移动端布局")).toBeTruthy();
  await user.click(panel.getByRole("button", { name: "看板" }));
  expect(panel.getByRole("heading", { name: "任务看板" })).toBeTruthy();
  expect(panel.getByRole("button", { name: "调整移动端布局，任务操作" })).toBeTruthy();
  const card = panel.getByRole("button", { name: /调整移动端布局.*云枫/ });
  expect(card.textContent).toContain("测试助手");
  await user.click(card);
  expect(screen.getByDisplayValue("保留原草稿")).toBeTruthy();
  await user.click(screen.getByText("同意"));
  await screen.findByText("已确认，布局调整完成。");
  await user.click(screen.getByTitle("打开侧栏"));
  await user.click(screen.getByRole("button", { name: "团队" }));
  const group = within(screen.getByRole("group", { name: "测试助手" }));
  await user.click(await group.findByRole("button", { name: /调整移动端布局.*已完成/ }));
  expect(screen.getByDisplayValue("保留原草稿")).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

it("真实电脑可直接用看板，团队需明确选择演示电脑", async () => {
  const user = userEvent.setup();
  saveGatewaySettings({ baseUrl: "https://example.test", token: "fixture" });
  vi.spyOn(GatewayClient.prototype, "subscribeTaskSummary").mockReturnValue(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, tasks: [], total: 0 })));
  render(<App />);
  await user.click(await screen.findByTitle("打开侧栏"));
  await user.click(screen.getByRole("button", { name: "看板" }));
  const panel = within(screen.getByRole("region", { name: "看板与团队" }));
  expect(panel.queryByText(/演示数据/)).toBeNull();
  await user.click(panel.getByRole("button", { name: "团队" }));
  expect(screen.getByText(/团队仅供演示/)).toBeTruthy();
  await user.click(screen.getByTitle("关闭"));
  await user.click(panel.getByTitle("返回侧栏"));
  await user.click(screen.getByRole("button", { name: "团队" }));
  await user.click(screen.getByText("设计工作站", { selector: ".pc-picker button" }));
  expect(await screen.findByRole("group", { name: "设计助手" })).toBeTruthy();
  expect(screen.queryByRole("group", { name: "测试助手" })).toBeNull();
});

it("已配置电脑只在明确选择后切到演示，结束真实订阅并保留配置", async () => {
  const user = userEvent.setup();
  saveGatewaySettings({ baseUrl: "https://example.test", token: "fixture" });
  const stop = vi.fn();
  vi.spyOn(GatewayClient.prototype, "subscribeTaskSummary").mockReturnValue(stop);
  const fetch = vi.fn().mockImplementation(async () => Response.json({ ok: true, tasks: [], total: 0 }));
  vi.stubGlobal("fetch", fetch);
  render(<App />);
  await user.click(await screen.findByTitle("更多输入选项"));
  await user.click(screen.getByText("终端"));
  expect(screen.getByText("切换到演示电脑")).toBeTruthy();
  expect(screen.queryByLabelText("命令")).toBeNull();
  await user.click(screen.getByTitle("关闭"));
  expect(stop).not.toHaveBeenCalled();
  await user.click(await screen.findByTitle("更多输入选项"));
  await user.click(screen.getByText("终端"));
  await user.click(screen.getByText("办公电脑", { selector: ".pc-picker button" }));
  await screen.findByLabelText("命令");
  expect(stop).toHaveBeenCalledTimes(1);
  fetch.mockClear();
  await user.type(screen.getByLabelText("命令"), "pwd{Enter}");
  expect(fetch).not.toHaveBeenCalled();
  expect(localStorage.getItem("yf-gateway-token")).toBe("fixture");
});

it("快速 A → B → A 切换时丢弃迟到的对话和事件", async () => {
  const pc = new DemoComputer("office");
  const [a, b] = (await pc.loadTasks()).tasks;
  let complete!: (value: SessionMessage[]) => void;
  const deferred = new Promise<SessionMessage[]>(resolve => { complete = resolve; });
  vi.spyOn(pc, "loadTaskConversation").mockReturnValueOnce(deferred);
  const listeners: ((event: TaskStreamEvent) => void)[] = [];
  vi.spyOn(pc, "subscribeTaskEvents").mockImplementation((_id, callback) => {
    listeners.push(callback);
    return () => {};
  });
  const { result } = renderHook(() => useTask(pc));
  await act(async () => {
    const stale = result.current.openTask(a);
    await result.current.openTask(b);
    await result.current.openTask(a);
    complete([{ role: "user", content: "旧对话" }]);
    await stale;
    listeners[0]({ type: "run_failed" });
  });
  expect(listeners).toHaveLength(2);
  expect(result.current.task?.id).toBe(a.id);
  expect(result.current.messages[0].content).toBe(a.title);
  expect(result.current.error).toBeNull();
});

it("分页可加载第一百条之后的任务，搜索不限首屏", async () => {
  const pc = new DemoComputer("studio");
  for (let i = 0; i < 105; i++) await pc.createTask("记录" + i);
  const { result, rerender } = renderHook(q => useTasks(pc, q), { initialProps: "" });
  await waitFor(() => expect(result.current.tasks).toHaveLength(100));
  await act(async () => result.current.loadMore());
  await waitFor(() => expect(result.current.tasks).toHaveLength(109));
  rerender("制作封面");
  await waitFor(() => expect(result.current.tasks).toHaveLength(1));
  expect(result.current.tasks[0].title).toBe("制作封面");
});

it("项目新建等待首次发送，失败保留草稿，重试沿用项目及选择的模型", async () => {
  const user = userEvent.setup();
  const create = vi.spyOn(DemoComputer.prototype, "createTask").mockRejectedValueOnce(new Error("创建失败"));
  render(<App />);
  await user.click(screen.getByText("体验演示"));
  await user.click(await screen.findByTitle("打开侧栏"));
  await user.click(await screen.findByTitle("在 实验记录 新建任务"));
  expect(screen.getByDisplayValue("/Projects/实验记录")).toBeTruthy();
  await user.click(screen.getByTitle("更多输入选项"));
  await user.click(screen.getByLabelText("选择模型"));
  await user.click(screen.getByText("快速模型"));
  await user.type(screen.getByLabelText("消息"), "汇总表格");
  expect(create).not.toHaveBeenCalled();
  await user.click(screen.getByTitle("发送"));
  await screen.findByText("创建失败");
  expect(screen.getByDisplayValue("汇总表格")).toBeTruthy();
  await user.click(screen.getByTitle("发送"));
  expect(create).toHaveBeenLastCalledWith("汇总表格", {
    cwd: "/Projects/实验记录", model: { provider: "demo", modelId: "fast" },
  });
  await screen.findByText(/已收到你的任务/);
});

it("输入工具与模型菜单逐层返回焦点，点击输入区收起并保留草稿", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByText("体验演示"));
  const input = await screen.findByLabelText("消息");
  await user.type(input, "草稿");
  const more = screen.getByTitle("更多输入选项");
  await user.click(more);
  const model = screen.getByLabelText("选择模型");
  await user.click(model);
  await user.tab();
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(model);
  expect(model.getAttribute("aria-expanded")).toBe("false");
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(more);
  expect(more.getAttribute("aria-expanded")).toBe("false");
  await user.click(more);
  await user.click(input);
  expect(screen.queryByLabelText("选择模型")).toBeNull();
  expect(screen.getByDisplayValue("草稿")).toBe(input);
});
