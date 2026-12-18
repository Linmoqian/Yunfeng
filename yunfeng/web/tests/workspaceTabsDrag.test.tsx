/* 标签拖放保留会话并允许移动到目标后方。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { App } from "antd";
import { cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TitleBarContent, TitleBarSlotsProvider, useTitleBarSlots } from "../src/components/titlebar/TitleBarSlots";
import { WorkspaceTabs } from "../src/features/workbench/components/WorkspaceTabs";
import { useWorkspaceTabs } from "../src/features/workbench/hooks/useWorkspaceTabs";


beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });

});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Host() {
  const slots = useTitleBarSlots();
  return <header aria-label="桌面标题栏"><div ref={slots?.setHost} /></header>;
}

function Example() {
  const tabs = useWorkspaceTabs();
  useEffect(() => { tabs.open({ id: "a", title: "甲", kind: "draft" }); tabs.open({ id: "b", title: "乙", kind: "draft" }); }, []);
  return <App><TitleBarSlotsProvider><Host /><TitleBarContent leadingWidth={6}><WorkspaceTabs tabs={tabs} onActivate={tabs.setActive} onClose={tabs.close} onNew={() => {}} onReopen={tabs.reopen} resolveTitle={(tab) => tab.title} /></TitleBarContent></TitleBarSlotsProvider></App>;
}
test("拖动标签到目标后方时保留激活标签", () => {
  render(<Example />);
  const tabs = screen.getByRole("tablist");

  expect(screen.getByLabelText("桌面标题栏").contains(tabs)).toBe(true);
  const first = screen.getByRole("tab", { name: "甲" }).parentElement!;
  const second = screen.getByRole("tab", { name: "乙" }).parentElement!;
  second.getBoundingClientRect = () => ({ left: 0, width: 100 } as DOMRect);
  const values = new Map<string, string>();
  const dataTransfer = { types: ["application/yunfeng-tab"], setData: (key: string, value: string) => values.set(key, value), getData: (key: string) => values.get(key) ?? "", effectAllowed: "", dropEffect: "" };
  fireEvent.dragStart(first, { dataTransfer });
  expect(values.get("application/yunfeng-tab")).toBe("a");
  const over = createEvent.dragOver(second, { dataTransfer });
  Object.defineProperty(over, "clientX", { value: 80 });
  fireEvent(second, over);
  expect(second.getAttribute("data-drop")).toBe("after");
  const drop = createEvent.drop(second, { dataTransfer });
  Object.defineProperty(drop, "clientX", { value: 80 });
  fireEvent(second, drop);
  expect(within(tabs).getAllByRole("tab").map((item) => item.textContent)).toEqual(["乙", "甲"]);
  expect(screen.getByRole("tab", { name: "乙" }).getAttribute("aria-selected")).toBe("true");
});

test("拖到标签栏尾部空白仍可落下，取消时清除指示线", () => {
  render(<Example />);
  const list = screen.getByRole("tablist");
  const [a, b] = within(list).getAllByRole("tab").map(item => item.parentElement!);
  a.getBoundingClientRect = () => new DOMRect(0, 0, 100, 30);
  b.getBoundingClientRect = () => new DOMRect(104, 0, 100, 30);
  const dataTransfer = { types: ["application/yunfeng-tab"], setData: vi.fn(), getData: () => "a" };
  const move = () => {
    fireEvent.dragStart(a, { dataTransfer });
    fireEvent(list, Object.assign(createEvent.dragOver(list, { dataTransfer }), { clientX: 280 }));
  };
  move();
  expect(b.getAttribute("data-drop")).toBe("after");
  fireEvent.dragEnd(a);
  expect(b.hasAttribute("data-drop")).toBe(false);
  move();
  fireEvent(list, Object.assign(createEvent.drop(list, { dataTransfer }), { clientX: 280 }));
  expect(within(list).getAllByRole("tab").map(item => item.textContent)).toEqual(["乙", "甲"]);
});

test("拖到右边缘持续滚动，离开立即停止", () => {
  render(<Example />);
  const list = screen.getByRole("tablist");
  list.getBoundingClientRect = () => new DOMRect(0, 0, 300, 30);
  Object.defineProperties(list, { scrollWidth: { value: 600 }, clientWidth: { value: 300 } });
  const source = screen.getByRole("tab", { name: "甲" }).parentElement!;
  const dataTransfer = { types: ["application/yunfeng-tab"], setData: vi.fn() };
  fireEvent.dragStart(source, { dataTransfer });
  vi.useFakeTimers();
  try {
    fireEvent(list, Object.assign(createEvent.dragOver(list, { dataTransfer }), { clientX: 298 }));
    vi.advanceTimersByTime(64);
    expect(list.scrollLeft).toBeGreaterThan(12);
    fireEvent.dragLeave(list);
    const position = list.scrollLeft;
    vi.advanceTimersByTime(64);
    expect(list.scrollLeft).toBe(position);
  } finally {
    vi.useRealTimers();
  }
});
