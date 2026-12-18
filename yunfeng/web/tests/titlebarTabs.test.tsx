/* 顶部标签与窗口控件隔离，分栏折叠不卸载标签和会话草稿。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { App } from "antd";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { useEffect } from "react";
import { TitleBar } from "../src/components/titlebar/TitleBar";
import { TitleBarSlotsProvider } from "../src/components/titlebar/TitleBarSlots";
import { WorkspaceShell } from "../src/features/workbench/components/WorkspaceShell";
import { WorkspaceTabs } from "../src/features/workbench/components/WorkspaceTabs";
import { useWorkspaceTabs } from "../src/features/workbench/hooks/useWorkspaceTabs";

vi.mock("../src/components/titlebar/useWindowControls", () => ({ useWindowControls: () => ({
  isDesktop: true, platform: "windows", error: null, isFocused: true, isMaximized: false,
  minimize: vi.fn(), toggleMaximize: vi.fn(), close: vi.fn(),
}) }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
afterEach(() => { cleanup(); localStorage.clear(); });

function Page() {
  const tabs = useWorkspaceTabs();
  useEffect(() => { tabs.open({ id: "draft", title: "会话草稿", kind: "draft" }); }, []);
  return <App><TitleBarSlotsProvider><TitleBar /><WorkspaceShell navigation={<p>导航</p>} workbench={<p>工具</p>}
    tabs={<WorkspaceTabs tabs={tabs} onActivate={tabs.setActive} onClose={tabs.close} onNew={() => {}} onReopen={tabs.reopen} resolveTitle={tab => tab.title} />}>
    <input aria-label="未发送草稿" defaultValue="继续分析" />
  </WorkspaceShell></TitleBarSlotsProvider></App>;
}

test("标签仅出现在顶部且不属于拖拽区，侧栏折叠保留标签和草稿", () => {
  render(<Page />);
  const titlebar = screen.getByLabelText("桌面标题栏");
  const tab = within(titlebar).getByRole("tab", { name: "会话草稿" });
  expect(screen.getAllByRole("tablist", { name: "已打开的标签页" })).toHaveLength(1);
  const minimize = within(titlebar).getByRole("button", { name: "最小化窗口" });
  expect(tab.compareDocumentPosition(minimize) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(tab.closest("[data-tauri-drag-region]")).toBeNull();
  for (const name of ["最小化窗口", "最大化窗口", "关闭窗口"]) {
    expect(within(titlebar).getByRole("button", { name }).closest("[data-tauri-drag-region]")).toBeNull();
  }
  const draft = screen.getByRole("textbox", { name: "未发送草稿" });
  fireEvent.click(screen.getByRole("button", { name: "收起工作区", exact: true }));
  expect(within(titlebar).getByRole("tab", { name: "会话草稿" })).toBe(tab);
  expect(screen.getByRole("textbox", { name: "未发送草稿" })).toBe(draft);
  expect((draft as HTMLInputElement).value).toBe("继续分析");
});

test("窄屏抽屉互斥，退出后恢复焦点并保留草稿与桌面偏好", () => {
  const width = window.innerWidth;
  try {
    window.innerWidth = 390;
    render(<Page />);
    const button = (name: string) => screen.getByRole("button", { name });
    const nav = button("显示或隐藏工作区");
    const tools = button("显示或隐藏工作台");
    const draft = screen.getByLabelText("未发送草稿");
    fireEvent.change(draft, { target: { value: "稍后发送" } });
    expect(nav.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(nav);
    expect(nav.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(tools);
    expect(nav.getAttribute("aria-pressed")).toBe("false");
    expect(tools.getAttribute("aria-pressed")).toBe("true");
    render(<div hidden><div role="dialog" aria-modal="true" /></div>);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.activeElement).toBe(tools);
    fireEvent.click(nav);
    fireEvent.click(button("关闭侧栏"));
    expect(screen.getByDisplayValue("稍后发送")).toBe(draft);
    window.innerWidth = 1200;
    fireEvent.resize(window);
    expect(nav.getAttribute("aria-pressed")).toBe("true");
    expect(tools.getAttribute("aria-pressed")).toBe("false");
  } finally {
    window.innerWidth = width;
  }
});

test("侧栏拖动只在落下时换边，取消保留原位", () => {
  render(<Page />);
  const grip = screen.getByRole("button", { name: "拖动工作区到另一侧" });
  const dataTransfer = { setData: vi.fn() };
  fireEvent.dragStart(grip, { dataTransfer });
  expect(screen.getByText("停靠到右侧")).toBeTruthy();
  fireEvent.dragEnd(grip);
  expect(screen.queryByText("停靠到右侧")).toBeNull();
  expect(screen.getByLabelText("将工作区移到右侧")).toBeTruthy();
  fireEvent.dragStart(grip, { dataTransfer });
  fireEvent.drop(screen.getByText("停靠到右侧"), { dataTransfer });
  expect(screen.getByLabelText("将工作区移到左侧")).toBeTruthy();
});
