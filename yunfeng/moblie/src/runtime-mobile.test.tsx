/* 登录网关后的移动工作区展示、命令与重连均从公开 HTTP 和 SSE 观察。
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { saveNotificationsEnabled } from "./lib/notifications";
import { screen, waitFor, act } from "@testing-library/react";
import { current, workspace } from "./runtime-mobile-lab";

it("移动会话用当前快照替代旧清单，发送消息携带已核实代次和独立身份", async () => {
  const { user, writes, reads } = workspace();
  await screen.findByRole("heading", { name: "核对样本" });
  expect(reads).toContain("/api/tasks/a/events?afterSeq=17");
  await user.type(screen.getByLabelText("消息"), "继续核对");
  await user.click(screen.getByTitle("发送"));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ type: "prompt", message: "继续核对", expectedGeneration: 8 });
  expect(writes[0].idempotencyKey).toEqual(expect.any(String));
});

it("工作区摘要提供实际下一步，按需展开节点和结果回执，不虚报百分比", async () => {
  const { user, writes } = workspace();
  await screen.findByRole("heading", { name: "核对样本" });
  const details = screen.getByRole("button", { name: /等待确认对照组/ });
  expect(details.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByText(/result-219/)).toBeNull();
  await user.click(details);
  expect(details.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText(/sample-2/)).toBeTruthy();
  expect(screen.getByText(/result-219/)).toBeTruthy();
  expect(screen.queryByText(/\d+%/)).toBeNull();
  await user.click(details);
  expect(writes).toHaveLength(0);
});

it("任务增量到达后核对新回执，已展开详情和本地草稿继续保留", async () => {
  const { user, publish } = workspace();
  await screen.findByRole("heading", { name: "核对样本" });
  await user.click(screen.getByRole("button", { name: /等待确认对照组/ }));
  await user.type(screen.getByLabelText("消息"), "我稍后确认");
  await act(async () => publish({
    ...current, currentAction: "新任务已完成", lastEventSeq: 18,
    runtime: { ...current.runtime, version: 5, actual: "completed", generation: 8 },
    summary: { ...current.summary, activities: [{ ...current.summary.activities[0], receipt: "result-220" }] },
  }));
  await screen.findByText("result-220");
  expect(screen.queryByText("result-219")).toBeNull();
  expect(screen.getByDisplayValue("我稍后确认")).toBeTruthy();
});

it("会话离线保留草稿，无法误发送，恢复连接后仍需本人提交", async () => {
  const { user, writes } = workspace();
  await screen.findByRole("heading", { name: "核对样本" });
  await user.type(screen.getByLabelText("消息"), "暂存草稿");
  await act(async () => { window.dispatchEvent(new Event("offline")); });
  expect((screen.getByTitle("发送") as HTMLButtonElement).disabled).toBe(true);
  await user.keyboard("{Enter}");
  expect(screen.getByDisplayValue("暂存草稿")).toBeTruthy();
  await act(async () => { window.dispatchEvent(new Event("online")); });
  await waitFor(() => expect((screen.getByTitle("发送") as HTMLButtonElement).disabled).toBe(false));
  expect(writes).toHaveLength(0);
  await user.click(screen.getByTitle("发送"));
  await waitFor(() => expect(writes).toHaveLength(1));
});

it("回执未知时保留未发送草稿，消息区不能显示成功", async () => {
  const { user, writes } = workspace(true);
  await screen.findByRole("heading", { name: "核对样本" });
  await user.type(screen.getByLabelText("消息"), "核对后再决定");
  await user.click(screen.getByTitle("发送"));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(screen.getByDisplayValue("核对后再决定")).toBeTruthy();
  expect(screen.queryByText("核对后再决定", { selector: "div" })).toBeNull();
  expect(screen.getAllByText("未取得提交回执").length).toBeGreaterThan(0);
});

it("凭据失效时公开健康页仍可访问，移动工作区只显示离线状态", async () => {
  const { reads } = workspace(false, true);
  await screen.findByLabelText("离线");
  expect(reads).not.toContain("/health");
});

it("只读工作流的状态只显示一次，不能误发会话命令", async () => {
  const { writes } = workspace(false, false, {
    ...current, currentAction: "证据验收通过", status: "completed",
    runtime: { ...current.runtime, business: "personal", actual: "completed" },
  });
  await screen.findByRole("heading", { name: "核对样本" });
  expect(screen.getAllByText(/已完成/)).toHaveLength(1);
  expect(screen.queryByLabelText("消息")).toBeNull();
  expect(screen.getByText(/在电脑上管理此工作流/)).toBeTruthy();
  expect(writes).toHaveLength(0);
});

it("从任务操作重命名也须绑定已读取的服务代次和独立请求", async () => {
  const { user, writes } = workspace();
  await screen.findByRole("heading", { name: "核对样本" });
  await user.click(screen.getByRole("button", { name: "任务操作" }));
  const field = screen.getByLabelText("任务名称");
  await user.clear(field);
  await user.type(field, "下一批样本");
  await user.click(screen.getByRole("button", { name: "重命名" }));
  await screen.findByRole("heading", { name: "下一批样本" });
  expect(writes).toEqual([{ name: "下一批样本", expectedGeneration: 8, idempotencyKey: expect.any(String) }]);
});

it("任务操作页离线后禁止改名和归档，恢复时不补发", async () => {
  const { user, writes } = workspace();
  await screen.findByRole("heading", { name: "核对样本" });
  await user.click(screen.getByRole("button", { name: "任务操作" }));
  await user.type(screen.getByLabelText("任务名称"), "一");
  await act(async () => { window.dispatchEvent(new Event("offline")); });
  for (const name of ["重命名", "归档"]) {
    const control = screen.getByRole("button", { name }) as HTMLButtonElement;
    expect(control.disabled).toBe(true);
    await user.click(control);
  }
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(writes).toEqual([]);
});

it("新会话离线时保留草稿，联网后仍等待手动发送", async () => {
  const { user, writes } = workspace();
  await screen.findByRole("heading", { name: "核对样本" });
  await user.click(screen.getByTitle("新建任务"));
  await user.type(screen.getByLabelText("消息"), "离线的新任务");
  await act(async () => { window.dispatchEvent(new Event("offline")); });
  expect((screen.getByTitle("发送") as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(screen.getByDisplayValue("离线的新任务")).toBeTruthy();
  expect(writes).toEqual([]);
});

it("团队派工只读时不提供普通任务重试、归档和会话消息", async () => {
  const { user, writes } = workspace(false, false, {
    ...current, currentAction: "等待成员确认", status: "failed",
    runtime: { ...current.runtime, business: "team", actual: "failed" },
  });
  await screen.findByRole("heading", { name: "核对样本" });
  await user.click(screen.getByRole("button", { name: "任务操作" }));
  expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
  expect(screen.queryByRole("button", { name: "归档" })).toBeNull();
  expect(screen.queryByLabelText("消息")).toBeNull();
  expect(writes).toEqual([]);
});

it("后台本机提醒聚合当批任务，优先提示待核对结果，重复快照只提醒一次", async () => {
  const notices: { title: string; body: string }[] = [];
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  vi.stubGlobal("Notification", class {
    static permission = "granted";
    constructor(title: string, { body }: { body: string }) { notices.push({ title, body }); }
  });
  saveNotificationsEnabled(true);
  const others = ["b", "c", "d", "e"].map(id => ({ ...current, id, status: "running" }));
  const { summary, reads } = workspace(false, false, current, others);
  await screen.findByRole("heading", { name: "核对样本" });
  expect(notices).toEqual([]);
  const next = [
    { ...current, status: "completed" },
    { ...others[0], status: "waiting_input" },
    { ...others[1], status: "waiting_approval" },
    { ...others[2], status: "failed" },
    { ...others[3], runtime: { ...current.runtime, actual: "reconciling" } },
  ];
  await act(async () => summary(next));
  await waitFor(() => expect(notices).toHaveLength(1));
  expect(notices[0].title).toMatch(/P0.*待核对/);
  expect(notices[0].body).toContain("5 个任务");
  await act(async () => summary(next));
  await waitFor(() => expect(reads.filter(path => path.startsWith("/api/tasks?"))).toHaveLength(3));
  expect(notices).toHaveLength(1);
});

it("设置明确说明本机提醒范围和退出后的限制", async () => {
  const { user } = workspace();
  await screen.findByRole("heading", { name: "核对样本" });
  await user.click(screen.getByTitle("设置"));
  expect(await screen.findByText("本机提醒")).toBeTruthy();
  expect(screen.getByText(/退出后无法接收远程推送/)).toBeTruthy();
  expect(screen.queryByText(/断线期间的完成事件会在重连后补发/)).toBeNull();
});

it("重新打开设置时默认遮挡连接凭据", async () => {
  const { user } = workspace();
  await screen.findByRole("heading", { name: "核对样本" });
  await user.click(screen.getByTitle("设置"));
  const field = await screen.findByLabelText("Token");
  expect((field as HTMLInputElement).type).toBe("password");
});
