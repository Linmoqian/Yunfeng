// 在工作台核对新建科研目标和后续验收草案，确认前不提交变更。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "antd";
import { afterEach, expect, test, vi } from "vitest";
import { details, research } from "./runtime-workbench-lab";
import { TaskFocusPanel } from "../src/features/workbench/TaskFocusPanel";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function preview(agents?: (body: Record<string, string>) => Response) {
  const styles = window.getComputedStyle;
  vi.stubGlobal("getComputedStyle", (element: Element) => styles(element));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  const posts: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (path === "/api/runtime/agents" && init?.method === "POST" && agents) return agents(JSON.parse(String(init.body)));
    if (path === "/api/tasks" && init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      return Response.json({ task: { id: "task-1" }, sessionId: "session-1" });
    }
    return Response.json({});
  });
  const user = userEvent.setup();
  render(<App><TaskFocusPanel draft sessions={[]} onTaskUpdated={() => {}}
    modelSelection={{ provider: "local", modelId: "study" }} /></App>);
  fireEvent.click(screen.getByText("科研"));
  fireEvent.change(screen.getByLabelText("输入消息"), { target: { value: "压缩样本" } });
  fireEvent.click(screen.getByLabelText("发送消息"));
  expect(posts).toEqual([]);
  await screen.findByRole("dialog", { name: "核对研究目标" });
  return { user, posts };
}

test("研究目标可预览和更正，确认后仅创建一次", { timeout: 15000 }, async () => {
  const { user, posts } = await preview();
  const goal = screen.getByLabelText("研究目标");
  expect((goal as HTMLTextAreaElement).value).toBe("压缩样本");
  fireEvent.change(goal, { target: { value: "压缩样本并校验数据" } });
  fireEvent.click(screen.getByText("补充要求"));
  for (const [label, value] of Object.entries({
    限制条件: "仅用 CPU", 禁止事项: "不得删除原始文件", 偏好: "简明", 不可变条件: "输入不变", 交付物: "报告",
  })) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.change(screen.getByLabelText("项目目录"), { target: { value: "/workspace" } });
  const budget = screen.getByLabelText("决策预算");
  await user.clear(budget);
  await user.type(budget, "6");
  expect(screen.getByText(/数据使用/).textContent).toContain("study");
  await user.click(screen.getByRole("button", { name: "确认并开始" }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toMatchObject({
    mode: "research", message: "压缩样本并校验数据",
    brief: { constraints: "仅用 CPU", prohibited: "不得删除原始文件", preferences: "简明", invariants: "输入不变", deliverables: "报告" },
    cwd: "/workspace", decisionBudget: 6, model: { provider: "local", modelId: "study" },
  });
  expect(posts[0]).not.toHaveProperty("continuation");
  expect(posts[0]).not.toHaveProperty("authority");
});

test("独立验收限定同一份输入、报告、指标、还原文件与降幅基线", { timeout: 20000 }, async () => {
  const { posts } = await preview();
  fireEvent.click(screen.getByLabelText("指定验收条件"));
  expect(screen.getByText(/candidateId/).textContent).toContain("inputSha256");
  fireEvent.click(screen.getByLabelText("与基线对比"));
  for (const [label, value] of Object.entries({
    输入文件: "input.bin", 验收报告: "report.json", 还原文件: "restored.bin",
    "指标 1": "accuracy", "阈值 1": "0.97", 基线报告: "before.json", 降幅指标: "size", "最低降幅 (%)": "20",
  })) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByText("确认并开始"));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].brief).toEqual({});
  expect(posts[0].acceptance).toEqual({
    input: "input.bin", report: "report.json", output: "restored.bin",
    metrics: [{ key: "accuracy", operator: ">=", value: 0.97 }],
    reduction: { baseline: "before.json", key: "size", minimumPercent: 20 },
  });
});

test("后续默认关闭，选择仅提建议后须指定期限和额度，不能沿用已撤回的执行授权", { timeout: 20000 }, async () => {
  const { posts } = await preview();
  fireEvent.click(screen.getByText("达标后"));
  expect((screen.getByLabelText("不继续") as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByLabelText("持续探索"));
  fireEvent.click(screen.getByLabelText("仅提建议"));
  fireEvent.click(screen.getByText("确认并开始"));
  expect(await screen.findByText("请选择未来的到期时间")).toBeTruthy();
  expect(posts).toHaveLength(0);
  const expiresAt = "2098-04-01T16:30";
  fireEvent.change(screen.getByLabelText("授权到期"), { target: { value: expiresAt } });
  fireEvent.change(screen.getByLabelText("后续目录"), { target: { value: ".lin/experiments/future" } });
  fireEvent.click(screen.getByText("确认并开始"));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].continuation).toEqual({
    mode: "suggest", directory: ".lin/experiments/future", maxRuns: 1, expiresAt: new Date(expiresAt).toISOString(),
    perRun: { maxCycles: 4, decisionBudget: 1, requests: 6, experiments: 2 },
  });
  expect(posts[0]).not.toHaveProperty("authority");
});

test("显式持续探索时展示 L4 数据用途及额度边界，只提交本次填写的范围", { timeout: 20000 }, async () => {
  const { posts } = await preview();
  fireEvent.click(screen.getByText("达标后"));
  fireEvent.click(screen.getByLabelText("持续探索"));
  const notice = (await screen.findByText(/L4/)).textContent;
  expect(notice).toContain("读取、处理、发送给模型和保存");
  expect(notice).toContain("自动创建独立任务");
  const expiresAt = "2098-04-01T16:30";
  fireEvent.change(screen.getByLabelText("授权到期"), { target: { value: expiresAt } });
  fireEvent.change(screen.getByLabelText("最多次数"), { target: { value: "3" } });
  fireEvent.change(screen.getByLabelText("单次请求数"), { target: { value: "4" } });
  expect(await screen.findByText(/最多 3 次，共至多 12 次请求/)).toBeTruthy();
  expect(posts).toHaveLength(0);
  fireEvent.click(screen.getByText("确认并开始"));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].authority).toEqual({ level: "L4", uses: ["read", "process", "model", "persist"] });
  expect(posts[0].continuation).toEqual({
    mode: "explore", directory: ".lin/experiments/next", maxRuns: 3, expiresAt: new Date(expiresAt).toISOString(),
    perRun: { maxCycles: 4, decisionBudget: 1, requests: 4, experiments: 2 },
  });
});

test("维持目标仅对指定验收条件可用，确认 L4 后不沿用探索目录", { timeout: 20000 }, async () => {
  const { posts } = await preview();
  fireEvent.click(screen.getByText("达标后"));
  expect((screen.getByLabelText("维持目标") as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("指定验收条件"));
  for (const [label, value] of Object.entries({
    输入文件: "input.bin", 验收报告: ".lin/experiments/report.json", "指标 1": "accuracy", "阈值 1": "0.97",
  })) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByLabelText("持续探索"));
  await screen.findByLabelText("后续目录");
  fireEvent.click(screen.getByLabelText("维持目标"));
  expect(await screen.findByText(/L4.*原验收条件/)).toBeTruthy();
  expect(screen.queryByLabelText("后续目录")).toBeNull();
  const expiresAt = "2098-04-01T16:30";
  fireEvent.change(screen.getByLabelText("授权到期"), { target: { value: expiresAt } });
  fireEvent.click(screen.getByText("确认并开始"));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].authority).toEqual({ level: "L4", uses: ["read", "process", "model", "persist"] });
  expect(posts[0].continuation).toEqual({
    mode: "maintain", maxRuns: 1, expiresAt: new Date(expiresAt).toISOString(),
    perRun: { maxCycles: 4, decisionBudget: 1, requests: 6, experiments: 2 },
  });
});

async function chooseAgent() {
  const queries: Record<string, string>[] = [];
  const { posts } = await preview(body => {
    queries.push(body);
    const agents = body.cwd === "/allowed" ? [{ id: "member-2", name: "项目复核主体", source: "local_registration" }] : [];
    return Response.json({ agents, defaultAgentId: "local" });
  });
  const cwd = screen.getByLabelText("项目目录");
  expect(screen.queryByLabelText("执行主体")).toBeNull();
  fireEvent.change(cwd, { target: { value: "/allowed" } });
  const picker = await screen.findByRole("combobox", { name: "执行主体" }, { timeout: 3200 });
  expect(queries).toEqual([{ action: "available", cwd: "/allowed" }]);
  fireEvent.mouseDown(picker);
  fireEvent.click(await screen.findByText("项目复核主体"));
  return { cwd, posts, queries };
}

test("执行主体仅查当前项目的授权项，显式选择后附在新任务中", { timeout: 20000 }, async () => {
  const { posts } = await chooseAgent();
  expect(posts).toHaveLength(0);
  fireEvent.click(screen.getByText("确认并开始"));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toMatchObject({ cwd: "/allowed", agentId: "member-2", mode: "research" });
});

test("选择后可核对准确主体身份，切换项目立即移除原主体，目标只使用本机默认", { timeout: 20000 }, async () => {
  const { cwd, posts, queries } = await chooseAgent();
  expect(await screen.findByText("主体 ID · member-2")).toBeTruthy();
  fireEvent.change(cwd, { target: { value: "/different" } });
  expect(screen.queryByText("主体 ID · member-2")).toBeNull();
  await waitFor(() => expect(queries[1]).toEqual({ action: "available", cwd: "/different" }), { timeout: 2200 });
  expect(screen.queryByLabelText("执行主体")).toBeNull();
  fireEvent.click(screen.getByText("确认并开始"));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].cwd).toBe("/different");
  expect(posts[0]).not.toHaveProperty("agentId");
});

test("验收草案可更正，展开不会放行，提交只用工程师核过的条件和当前版本", { timeout: 12000 }, async () => {
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    writes.push({ path, body: JSON.parse(String(init?.body)) });
    return Response.json({ ok: true });
  });
  const value = research();
  const suggestion = { kind: "metric" as const, path: "model.json", key: "accuracy", operator: ">=" as const, value: 0.9 };
  const mission = value.autonomy!.decision!.mission;
  mission.brief = { prohibited: "不得外传样本" };
  mission.review = "pending";
  mission.proposedCondition = suggestion;
  const { user } = await details({ ...value, serviceGeneration: 4 });
  await user.click(await screen.findByRole("button", { name: "核对验收条件" }));
  expect(screen.queryByRole("button", { name: "继续" })).toBeNull();
  expect(screen.getByText(/不得外传样本/)).toBeTruthy();
  const input = screen.getByLabelText("项目内文件");
  expect((input as HTMLInputElement).value).toBe("model.json");
  await user.clear(input);
  await user.type(input, "checked.json");
  expect(writes).toEqual([]);
  await user.click(screen.getByRole("button", { name: "确认条件并继续" }));
  expect(await screen.findByText("已提交，等待任务更新")).toBeTruthy();
  expect(writes).toEqual([{ path: "/api/runtime/goals", body: {
    action: "confirm", taskId: "task-a", expectedVersion: 8, condition: { ...suggestion, path: "checked.json" },
  } }]);
});
