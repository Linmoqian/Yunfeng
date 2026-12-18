// 使用真实工作台和 HTTP / 事件边界核对侧栏及标签，不依赖刷新页面。
// Created on 2026-12-18
// @author: https://github.com/Linmoqian
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "antd";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { afterEach, expect, test, vi } from "vitest";
import { WorkbenchPage } from "../src/routes/workbench/WorkbenchPage";
import { ThemeProvider } from "../src/theme/ThemeProvider";
import workbench from "../src/store/workbenchSlice";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
});

const task = {
  schemaVersion: 1, id: "f876de87-656b-4e04-b462-25265712fcf1", sessionId: "workflow-session", source: "task",
  title: "原任务标题", mode: "development", cwd: "/project", status: "waiting_input", phase: "unknown",
  currentAction: "等待下次触发", activeToolNames: [], pendingApprovalIds: [], lastEventSeq: 12,
  runtime: { workflowId: "workflow-1", runId: "run-1", business: "personal", generation: 3, version: 8 },
  createdAt: "2026-12-17T10:00:00Z", updatedAt: "2026-12-17T11:00:00Z",
};

function page(tasks = [task], api?: (path: string, init?: RequestInit) => Response | undefined) {
  const sources = new Map<string, Source>();
  class Source {
    onmessage?: (event: MessageEvent) => void;
    constructor(readonly url: string) { sources.set(url.split("?")[0], this); }
    close() {}
    emit(data: unknown) { this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(data) })); }
  }
  vi.stubGlobal("EventSource", Source);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const response = api?.(path, init);
    if (response) return response;
    if (path.startsWith("/api/tasks?")) return Response.json({ tasks });
    if (path === "/api/health") return Response.json({ ok: true, runtimeGeneration: 3 });
    if (path === "/api/tasks/" + task.id) return Response.json({ task: tasks[0] });
    return Response.json({ context: { messages: [] }, interventions: [], ok: true, sessions: [], modelList: [] });
  });
  const store = configureStore({ reducer: { workbench } });
  history.replaceState(null, "", "/?task=" + task.id);
  render(<Provider store={store}><ThemeProvider><App><WorkbenchPage /></App></ThemeProvider></Provider>);
  return sources;
}

test("外部只更新标题时，导航与已打开的标签页同步变化", { timeout: 15000 }, async () => {
  const sources = page();
  await screen.findByLabelText("打开任务：原任务标题", {}, { timeout: 5000 });
  await screen.findByRole("tab", { name: "原任务标题" }, { timeout: 5000 });
  const event = { taskId: task.id, type: "task_updated", seq: 14, data: { title: "新任务标题" } };
  act(() => sources.get("/api/tasks/events")!.emit(event));
  await waitFor(() => expect(screen.getByLabelText("打开任务：新任务标题")).toBeTruthy());
  expect(screen.getByRole("tab", { name: "新任务标题" })).toBeTruthy();
});

test("个人任务同屏显示变更和排队信息时没有重复子元素键", { timeout: 15000 }, async () => {
  const log = vi.spyOn(console, "error");
  page();
  await screen.findByLabelText("输入消息", {}, { timeout: 8000 });
  const warnings = log.mock.calls.map(args => args.join(" ")).filter(line => line.includes("same key"));
  expect(warnings).toEqual([]);
});

test("已验收目标不能再补充，另建研究会话保留原任务", { timeout: 20000 }, async () => {
  const done = { ...task, status: "completed", mode: "research",
    runtime: { ...task.runtime, business: "research", actual: "completed" },
    autonomy: { phase: "COMPLETED", cycle: 4, maxCycles: 20, reason: "已验收", termination: { kind: "verified" } },
  };
  page([done]);
  const old = await screen.findByRole("tabpanel", { name: "原任务标题" }, { timeout: 5000 });
  const input = await within(old).findByLabelText("输入消息", {}, { timeout: 8000 });
  expect((input as HTMLTextAreaElement).disabled).toBe(true);
  expect(input.getAttribute("placeholder")).not.toContain("重新规划");
  expect(within(old).getByText(/原目标已验收/)).toBeTruthy();
  fireEvent.click(within(old).getByText("另建研究任务"));
  const fresh = await screen.findByPlaceholderText(/输入研究目标/);
  expect((fresh as HTMLTextAreaElement).disabled).toBe(false);
  expect(screen.getByLabelText("打开任务：原任务标题")).toBeTruthy();
});

function notice(id: string, status: string, actual = status) {
  return { ...task, id, status, sessionId: "session-" + id, title: "研究 " + id,
    runtime: { ...task.runtime, business: "research", workflowId: "flow-" + id, actual } };
}

test("工作台通知按优先级归并，重复审批只算一次，静默保留查阅入口与实际可达性", { timeout: 20000 }, async () => {
  const pending = { ...notice("p", "waiting_approval"), pendingApprovalIds: ["r1", "r1"] };
  page([task, notice("e", "completed"), pending, notice("u", "failed", "reconciling"), notice("f", "failed")]);
  const button = await screen.findByRole("button", { name: "工作台通知，待处理 1 条" }, { timeout: 7000 });
  fireEvent.click(button);
  const list = await screen.findByRole("region", { name: "工作台通知" });
  const priorities = within(list).getAllByRole("heading").map(item => item.textContent);
  expect(priorities).toEqual(["P0 待核对 · 1", "P1 失败 · 1", "P2 待审批 · 1", "P3 待输入 · 1", "P4 已完成 · 1"]);
  expect(list.textContent).toContain("本机已连接");
  expect(list.textContent).toContain("移动端送达未核实");
  fireEvent.click(within(list).getByRole("button", { name: "静默通知" }));
  expect(screen.getByRole("button", { name: "工作台通知，已静默" })).toBeTruthy();
  expect(within(list).getByRole("button", { name: "查看研究 p" })).toBeTruthy();
  expect(within(list).getByRole("button", { name: "恢复通知" })).toBeTruthy();
});

function approval(id: string, batchKey: string, risk = "R1") {
  const value = notice(id, "waiting_approval");
  return { ...value, mode: "research", pendingApprovalIds: ["r-" + id],
    autonomy: { goal: "验证结果", phase: "PAUSED", approvalId: "r-" + id,
      approvalScope: { digest: "digest-" + id, risk, batchKey } } };
}

async function approvals() {
  const rows = [approval("a", "main"), approval("b", "main"), approval("c", "main", "R3"),
    approval("d", "other"), approval("z", "")];
  const writes: { path: string; body: Record<string, string> }[] = [];
  page([task, ...rows], (path, init) => {
    const row = rows.find(item => path.split("/")[3] === item.id);
    if (!row) return;
    if (init?.method === "POST") {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      return Response.json({ ok: true });
    }
    if (path.endsWith("/interventions")) return Response.json({ interventions: [
      { id: row.autonomy.approvalId, status: "pending", kind: "confirm", title: "核对范围", message: "读取报告 " + row.id },
    ] });
    return Response.json({ task: row });
  });
  fireEvent.click(await screen.findByRole("button", { name: "工作台通知，待处理 5 条" }, { timeout: 7000 }));
  const list = await screen.findByRole("region", { name: "工作台通知" });
  fireEvent.click(within(list).getByRole("button", { name: "核对同范围请求（2）" }));
  const batch = await screen.findByRole("region", { name: "逐项核对" });
  await within(batch).findByText(/读取报告 b/);
  return { rows, writes, batch };
}

test("同范围低风险请求必须逐项核对，每项单独提交，其他风险与范围不可混入", { timeout: 20000 }, async () => {
  const { writes, batch } = await approvals();
  expect(within(batch).getAllByRole("checkbox")).toHaveLength(2);
  expect(batch.textContent).not.toMatch(/读取报告 [cdz]/);
  fireEvent.click(within(batch).getByLabelText("已核对研究 a"));
  expect((within(batch).getByRole("button", { name: "批准已核对项" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(within(batch).getByLabelText("已核对研究 b"));
  expect(writes).toHaveLength(0);
  fireEvent.click(within(batch).getByRole("button", { name: "批准已核对项" }));
  expect(await within(batch).findByText("已处理 2 条，待复核 0 条")).toBeTruthy();
  expect(writes.map(row => row.path)).toEqual(["/api/tasks/a/interventions/r-a", "/api/tasks/b/interventions/r-b"]);
  for (const { body } of writes) expect(body).toEqual({ decision: "approve", expectedGeneration: 3, idempotencyKey: expect.any(String) });
  expect(writes[0].body.idempotencyKey).not.toEqual(writes[1].body.idempotencyKey);
});

test("批量核对中版本变化的单项不可再写，保留其他任务已提交的独立结果", { timeout: 20000 }, async () => {
  const { rows, writes, batch } = await approvals();
  fireEvent.click(within(batch).getByLabelText("已核对研究 a"));
  fireEvent.click(within(batch).getByLabelText("已核对研究 b"));
  rows[1].runtime.version += 1;
  fireEvent.click(within(batch).getByRole("button", { name: "拒绝已核对项" }));
  expect(await within(batch).findByText("已处理 1 条，待复核 1 条")).toBeTruthy();
  expect(within(batch).getByText("研究 b · 请在原任务复核")).toBeTruthy();
  expect(writes.map(row => [row.path, row.body.decision])).toEqual([["/api/tasks/a/interventions/r-a", "reject"]]);
});

test("待确认验收条件计一次并定位原任务，确认后消失，等待文件和同任务重复审批不增加计数", { timeout: 25000 }, async () => {
  const review = { ...notice("goal", "waiting_input"), mode: "research",
    autonomy: { phase: "PAUSED", reason: "核对目标", cycle: 1, maxCycles: 10, goal: "核对结果",
      decision: { mission: { objective: "核对结果", review: "pending" }, nodes: [] } },
  };
  const dual = { ...review, id: "other", title: "已有关联审批", sessionId: "other-session", pendingApprovalIds: ["r1", "r1"] };
  const server = { value: review };
  const sources = page([task, review, dual, notice("file", "waiting_input")],
    path => path === "/api/tasks/goal" ? Response.json({ task: server.value }) : undefined);
  await screen.findByLabelText("打开任务：研究 goal", {}, { timeout: 7000 });
  fireEvent.click(screen.getByRole("button", { name: "工作台通知，待处理 2 条" }));
  const list = await screen.findByRole("region", { name: "工作台通知" });
  fireEvent.click(within(list).getByRole("button", { name: "核对验收条件：研究 goal" }));
  expect(await screen.findByRole("tab", { name: "研究 goal" })).toBeTruthy();
  server.value = { ...review, lastEventSeq: 15, autonomy: { ...review.autonomy,
    decision: { ...review.autonomy.decision, mission: { objective: "核对结果", review: "confirmed" } },
  } };
  act(() => sources.get("/api/tasks/events")!.emit({ type: "task_updated", taskId: review.id, seq: 15, data: server.value }));
  await waitFor(() => expect(screen.getByRole("button", { name: "工作台通知，待处理 1 条" })).toBeTruthy());
});

test("科研综述一键打开论文文稿，重开保留已有编辑并避免重复追加", { timeout: 50000 }, async () => {
  const done = { ...task, status: "completed", mode: "research",
    runtime: { ...task.runtime, business: "research", actual: "completed" },
    autonomy: { phase: "COMPLETED", cycle: 4, maxCycles: 20, reason: "已验收", termination: { kind: "verified" } },
  };
  const content = "# 公共卫生综述\n\n这里是正文。\n\n## 参考文献\n\n来源示例";
  const messages = [{ id: "request", role: "user", content: "写综述" }, { id: "result", role: "assistant", content }];
  page([done], path => path.includes("/conversation") ? Response.json({ context: { messages } }) : undefined);
  await screen.findByLabelText("输入消息", {}, { timeout: 18000 });
  const open = await screen.findByText("在论文文稿中打开", {}, { timeout: 6000 });
  const preview = screen.getByRole("button", { name: "查看全文与参考文献" });
  fireEvent.click(preview);
  expect(await screen.findByText("这里是正文。")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "收起全文" }));
  expect(preview.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(open);
  const title = await screen.findByLabelText("文稿标题", {}, { timeout: 5000 }) as HTMLInputElement;
  expect(title.value).toBe("公共卫生综述");
  fireEvent.change(title, { target: { value: "编辑后的标题" } });
  fireEvent.click(screen.getByRole("tab", { name: "原任务标题" }));
  fireEvent.click(await screen.findByRole("button", { name: "在论文文稿中打开" }));
  expect((await screen.findByLabelText("文稿标题") as HTMLInputElement).value).toBe("编辑后的标题");
  fireEvent.click(screen.getByText("预览"));
  expect(await within(screen.getByRole("tabpanel", { name: "论文文稿" })).findByText("这里是正文。")).toBeTruthy();
});
