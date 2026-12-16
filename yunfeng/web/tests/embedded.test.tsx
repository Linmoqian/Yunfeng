/* 从任务入口检查工作台切换、深链接及原对话连续性。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TaskSurface } from "../src/features/workbench/embedded/TaskSurface";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function surface(taskId?: string, research = false) {
  return <TaskSurface taskId={taskId} research={research} onGoal={() => undefined}>
    <textarea aria-label="发送消息" />
  </TaskSurface>;
}

it("开发任务深链接显示程序、通道和同一份对话，返回不丢草稿", async () => {
  const user = userEvent.setup();
  window.history.replaceState(null, "", "/?task=dev&view=embedded");
  render(surface("dev"));
  expect(screen.getByRole("region", { name: "程序与设备" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "通道与操作" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "生物工作台" })).toBeNull();
  const input = screen.getByRole("textbox", { name: "发送消息" });
  await user.type(input, "诊断草稿");
  await user.click(screen.getByRole("button", { name: "返回对话" }));
  expect(screen.getByRole("textbox")).toBe(input);
  expect(screen.getByDisplayValue("诊断草稿")).toBeTruthy();
  expect(window.location.search).toBe("?task=dev");
});

it("科研任务提供两个独立入口，键盘打开嵌入式视图，不把选择带到另一任务或草稿", async () => {
  const user = userEvent.setup();
  window.history.replaceState(null, "", "/?task=research&session=s");
  const { rerender } = render(surface("research", true));
  expect(screen.getByRole("button", { name: "生物工作台" })).toBeTruthy();
  const entry = screen.getByRole("button", { name: "嵌入式工作台" });
  entry.focus();
  await user.keyboard("{Enter}");
  expect(window.location.search).toBe("?task=research&session=s&view=embedded");
  expect(screen.queryByRole("button", { name: "生物工作台" })).toBeNull();
  rerender(surface("other"));
  expect(screen.queryByRole("region", { name: "通道与操作" })).toBeNull();
  expect(screen.getByRole("button", { name: "嵌入式工作台" })).toBeTruthy();
  rerender(surface());
  expect(screen.queryByRole("button", { name: "嵌入式工作台" })).toBeNull();
});

it("两个专业入口和仪表均在右侧工作台，中央对话不被工具替换或折叠", async () => {
  const user = userEvent.setup();
  const dock = document.createElement("aside");
  document.body.append(dock);
  try {
    const task = (active: boolean) => <TaskSurface taskId="dev" research dock={active ? dock : null} onGoal={()=>undefined}>
      <textarea aria-label="发送消息"/>
    </TaskSurface>;
    const {container,rerender} = render(task(true));
    const side = within(dock);
    const input = within(container).getByRole("textbox");
    await user.type(input,"保留草稿");
    expect(side.getByRole("button",{name:"生物工作台"})).toBeTruthy();
    await user.click(side.getByRole("button",{name:"嵌入式工作台"}));
    expect(side.getByRole("region",{name:"通道与操作"})).toBeTruthy();
    expect(within(container).queryByRole("button")).toBeNull();
    await user.click(side.getByRole("button",{name:"程序与设备"}));
    expect(side.queryByRole("region",{name:"程序与设备"})).toBeNull();
    await user.click(side.getByRole("button",{name:"通道与操作"}));
    expect(side.getByRole("region",{name:"通道与操作"})).toBeTruthy();
    expect(within(container).getByDisplayValue("保留草稿")).toBe(input);
    rerender(task(false));
    expect(dock.childElementCount).toBe(0);
    expect(within(container).queryByRole("region",{name:"通道与操作"})).toBeNull();
  } finally { dock.remove(); }
});

it("本机未配置时可以复查，服务握手通过仍须选择实际设备", async () => {
  const user = userEvent.setup();
  window.history.replaceState(null, "", "/?task=dev&view=embedded");
  let online = false;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url !== "/api/hardware/status") throw new Error("unknown path");
    return online ? Response.json({ protocol: 1, version: "0.1.0", capabilities: ["resource.reserve"] })
      : Response.json({ error: "HARDWARE_NOT_CONFIGURED" }, { status: 503 });
  });
  render(surface("dev"));
  expect(await screen.findByText("硬件服务未配置")).toBeTruthy();
  online = true;
  await user.click(screen.getByRole("button", { name: "刷新服务状态" }));
  expect(await screen.findByText("v0.1.0")).toBeTruthy();
  expect(screen.getByText("尚未选择串口")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "CAN" }));
  expect(screen.getByText("尚未选择 CAN 通道")).toBeTruthy();
});

it("同一任务浏览器前进后退恢复工作台和原对话", async () => {
  window.history.replaceState(null, "", "/?task=dev");
  render(surface("dev"));
  window.history.pushState(null, "", "/?task=dev&view=embedded");
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(await screen.findByRole("region", { name: "嵌入式工作台" })).toBeTruthy();
  window.history.replaceState(null, "", "/?task=dev");
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(await screen.findByRole("button", { name: "嵌入式工作台" })).toBeTruthy();
});

it("右侧仪表支持键盘定位，切换前保持当前视图并禁用最后一个可见分栏",async()=>{
  const user=userEvent.setup();
  window.history.replaceState(null,"","/?task=dev&view=embedded");
  render(surface("dev"));
  const tabs=within(screen.getByRole("group",{name:"选择视图"}));
  const serial=tabs.getByRole("button",{name:"串口"});
  const proof=tabs.getByRole("button",{name:"证据"});
  serial.focus();
  await user.keyboard("{End}");
  expect(document.activeElement).toBe(proof);
  expect(serial.getAttribute("aria-pressed")).toBe("true");
  await user.keyboard("{ArrowLeft}{Enter}");
  expect(tabs.getByRole("button",{name:"信号分析"}).getAttribute("aria-pressed")).toBe("true");
  await user.click(screen.getByRole("button",{name:"程序与设备"}));
  expect(screen.getByRole("button",{name:"通道与操作"}).hasAttribute("disabled")).toBe(true);
});
