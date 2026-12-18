// 通过工作台既有运行胶囊查看科研决策、预算和回执。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { details, research, stamp } from "./runtime-workbench-lab";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test("运行详情解释选择依据、已用决策预算以及当前运行身份", async () => {
  await details();
  expect(await screen.findByText("核对独立样本")).toBeTruthy();
  expect(screen.getByText("独立验证集尚未使用")).toBeTruthy();
  expect(screen.getByText("决策预算已用 3 / 12")).toBeTruthy();
  expect(screen.getByText("run-a")).toBeTruthy();
});

test("独立核验展示同一候选、实际差距和输入报告证据，不把节点成功当作通过", async () => {
  const value = research();
  const decision = value.autonomy!.decision!;
  decision.nodes[0].status = "succeeded";
  const rule = { key: "accuracy", operator: ">=" as const, value: 0.95 };
  decision.acceptance = { input: "dataset.bin", report: "candidate.json", metrics: [rule] };
  decision.assessment = { status: "partial", candidateId: "candidate-3", inputSha256: "input-hash",
    reportSha256: "report-hash", checks: [{ ...rule, actual: 0.9, gap: 0.05 }] };
  await details(value);
  const facts = await screen.findByLabelText("独立验收");
  expect(facts.textContent).toContain("部分达标");
  expect(facts.textContent).toContain("candidate-3");
  expect(facts.textContent).toContain("accuracy >= 0.95");
  expect(facts.textContent).toContain("实测 0.9，差距 0.05");
  expect(facts.textContent).toContain("dataset.bin");
  expect(facts.textContent).toContain("candidate.json");
  expect(facts.textContent).toContain("input-hash");
  expect(facts.textContent).toContain("report-hash");
});

test("按需查询用量和回执，区分已结算、预留和未知，只使用同一任务版本的公开依据", async () => {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    requests.push((init?.method || "GET") + " " + path);
    return Response.json({
      taskId: "task-a", version: 8, tokens: { used: 70, reserved: 10, unknown: 5, remaining: 15, limit: 100 },
      money: { mode: "usage", status: "unknown", unknownAttempts: 1 },
    });
  });
  const value = research();
  const common = { activityId: "act-3", attemptId: "try-2", attempt: 2, startedAt: stamp,
    completedAt: "2026-12-17T10:00:01.500Z", status: "succeeded" as const, thinking: "不要披露", output: "原始正文" };
  value.autonomy!.jobActivities = [{ ...common, jobId: "job-3", kind: "file", receipt: "sha256:" + "d".repeat(64) }];
  value.autonomy!.modelActivities = [{ ...common, kind: "model", activityId: "model-call", attemptId: "model-attempt",
    model: { provider: "local", modelId: "research" }, usage: { totalTokens: 70 } }];
  const { user } = await details(value);
  expect(requests).toEqual([]);
  await user.click(screen.getByRole("button", { name: "用量和回执" }));
  expect(await screen.findByText(/模型令牌 · 已用 70/)).toBeTruthy();
  const facts = screen.getByLabelText("用量和回执明细").textContent;
  expect(facts).toContain("预留 10，待核对 5，剩余 15");
  expect(facts).toContain("费用未知");
  expect(facts).toContain("第 2 次尝试");
  expect(facts).toContain("1500 ms");
  expect(facts).toContain("local / research");
  expect(facts).toContain("sha256:" + "d".repeat(64));
  expect(facts).not.toMatch(/不要披露|原始正文/);
  expect(requests).toEqual(["GET /api/runtime/tasks/task-a/budget"]);
});

test("共享限额分别列出全局和当前主体的实际剩余，无关主体和无限额项不混入", async () => {
  const used = { used: 10, reserved: 3, unknown: 2 };
  const shared = [
    { scope: "global", version: 2, tokens: { ...used, limit: 100, remaining: 85 }, requests: used },
    { scope: "agent", version: 7, agentId: "agent-a", writeBytes: { ...used, limit: 64, remaining: 49 } },
    { scope: "agent", version: 1, agentId: "other", tokens: { ...used, limit: 17, remaining: 2 } },
  ];
  vi.stubGlobal("fetch", async () => Response.json({
    taskId: "task-a", version: 8, activeMs: { ...used, limit: 400, remaining: 385 }, shared, money: { status: "none" },
  }));
  const { user } = await details();
  await user.click(screen.getByRole("button", { name: "用量和回执" }));
  expect(await screen.findByText(/全局共享 · 模型令牌.*剩余 85/)).toBeTruthy();
  expect(screen.getByText(/当前主体共享 · 写入字节.*剩余 49/)).toBeTruthy();
  expect(screen.getByText(/活跃毫秒.*剩余 385/)).toBeTruthy();
  expect(screen.queryByText(/当前主体共享 · 模型令牌|全局共享 · 模型请求/)).toBeNull();
});

function completed() {
  const value = research();
  value.status = "completed";
  value.serviceGeneration = 4;
  value.autonomy!.phase = "COMPLETED";
  value.autonomy!.termination = { kind: "verified", at: stamp };
  value.autonomy!.suggestion = {
    objective: "检查第三种样本", source: "实验实测", value: "验证泛化性", cost: 2, at: stamp,
    condition: { kind: "file_exists", path: "third.json" }, evidenceJobId: "job-2",
  };
  return value;
}

test("探索候选只读核对后才可单独激活，原任务保留验收结果", async () => {
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    writes.push({ path, body: JSON.parse(String(init?.body)) });
    return Response.json({ ok: true, taskId: "child-1" });
  });
  const { user } = await details(completed());
  await user.click(screen.getByRole("button", { name: "目标与来源" }));
  const facts = screen.getByLabelText("目标与来源").textContent;
  expect(facts).toContain("工程师正式任务");
  expect(facts).toContain("原目标已验收");
  expect(facts).toContain("探索候选 · 检查第三种样本");
  expect(facts).toContain("验证泛化性");
  expect(facts).toContain("预计成本 2");
  expect(facts).toContain("文件存在 · third.json");
  expect(facts).toContain("实验实测 · job-2");
  expect(writes).toEqual([]);
  await user.click(screen.getByRole("button", { name: "另建并激活" }));
  expect(await screen.findByText("已激活独立任务 · child-1")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "另建并激活" })).toBeNull();
  expect(writes).toEqual([{ path: "/api/runtime/goals", body: { action: "activate", taskId: "task-a", expectedVersion: 8 } }]);
});

test("独立探索保留父任务、根任务和执行序号，超限建议禁止激活", async () => {
  const value = completed();
  value.autonomy!.origin = { kind: "explore", parentTaskId: "parent-3", rootTaskId: "first-1", ordinal: 2 };
  value.autonomy!.suggestion!.reason = "新目标超过单次额度";
  const { user } = await details(value);
  await user.click(screen.getByRole("button", { name: "目标与来源" }));
  const facts = screen.getByLabelText("目标与来源").textContent;
  expect(facts).toContain("独立探索 · 第 2 次");
  expect(facts).toContain("父任务 · parent-3");
  expect(facts).toContain("根任务 · first-1");
  expect(facts).not.toContain("工程师正式任务");
  expect(facts).toContain("暂不可执行 · 新目标超过单次额度");
  expect(screen.queryByRole("button", { name: "另建并激活" })).toBeNull();
});

async function adjustBudget(value = research()) {
  const writes: unknown[] = [];
  const tokens = { used: 10, reserved: 3, unknown: 2, limit: 100, remaining: 85 };
  const shared = [{ scope: "global", version: 2, tokens }];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") writes.push({ path, body: JSON.parse(String(init.body)) });
    return Response.json({ taskId: "task-a", version: 8, shared, money: { status: "none" } });
  });
  const { user } = await details({ ...value, serviceGeneration: 4 });
  await user.click(screen.getByRole("button", { name: "用量和回执" }));
  await user.click(await screen.findByRole("button", { name: "调整预算" }));
  return { writes, user };
}

test("共享预算追加明确范围与双版本，提请后等待单项审批", { timeout: 12000 }, async () => {
  const { writes, user } = await adjustBudget();
  await user.click(screen.getByRole("radio", { name: "全局共享 · 模型令牌 · 上限 100" }));
  await user.type(screen.getByLabelText("新上限"), "140");
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "申请追加" }));
  expect(await screen.findByText("已申请，请在当前任务单独审批。")).toBeTruthy();
  expect(writes).toEqual([{ path: "/api/runtime/tasks/task-a/budget", body: {
    action: "requestIncrease", expectedVersion: 8, scope: "global", scopeVersion: 2, field: "tokens", limit: 140,
  } }]);
});

test("下调本任务决策预算先说明计划影响，只提交一次且不自动继续", { timeout: 12000 }, async () => {
  const { writes, user } = await adjustBudget();
  await user.click(screen.getByRole("radio", { name: "本任务 · 决策预算 · 上限 12" }));
  await user.type(screen.getByLabelText("新上限"), "7");
  expect(screen.getByText("下调会使原计划失效，下次继续时重新规划。")).toBeTruthy();
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "确认下调" }));
  expect(await screen.findByText("预算已下调，请核对后继续。")).toBeTruthy();
  expect(writes).toEqual([{ path: "/api/runtime/tasks/task-a/budget", body: {
    action: "reduce", expectedVersion: 8, field: "decisionBudget", limit: 7,
  } }]);
});

test("运行中改额度先提示暂停，不显示可提交输入", async () => {
  const value = research();
  value.autonomy!.phase = "PLANNING";
  value.status = "running";
  const { writes } = await adjustBudget(value);
  expect(screen.getByText("请先暂停任务，等在途操作和审批结束后再调整。")).toBeTruthy();
  expect(screen.queryByLabelText("新上限")).toBeNull();
  expect(writes).toHaveLength(0);
});

async function continuation(status: "active" | "paused" | "stopped") {
  const value = completed();
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    writes.push({ path, body: JSON.parse(String(init?.body)) });
    return Response.json({ ok: true });
  });
  delete value.autonomy!.suggestion;
  value.autonomy!.continuation = {
    mode: "maintain", directory: ".lin/experiments", status, runs: [{ taskId: "repair-1" }],
    maxRuns: 3, expiresAt: "2098-01-31T02:00:00Z",
    perRun: { maxCycles: 4, decisionBudget: 1, requests: 6, experiments: 2 },
  };
  const { user } = await details(value);
  await user.click(screen.getByRole("button", { name: "目标与来源" }));
  return { writes, user };
}

test("按原目标版本暂停后续维护，显示已启动任务和有效期，写入回执前后不伪造停止", async () => {
  const { user, writes } = await continuation("active");
  const record = screen.getByLabelText("后续运行");
  expect(record.textContent).toContain("维持目标 · 已启用");
  expect(record.textContent).toContain("已启动 1 / 3 次");
  expect(record.textContent).toContain("repair-1");
  expect(record.textContent).toContain("2098-01-31T02:00:00Z");
  expect(record.textContent).toContain("单次最多 4 轮、6 次请求、2 次实验");
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "暂停后续运行" }));
  expect(await screen.findByText("已提交，等待任务更新")).toBeTruthy();
  expect(record.textContent).not.toContain("已停止");
  expect(writes).toEqual([{ path: "/api/runtime/goals", body: { action: "pause", taskId: "task-a", expectedVersion: 8 } }]);
});

test("已暂停维护按原版本恢复，不重启已验收的父任务", async () => {
  const { user, writes } = await continuation("paused");
  expect(screen.getByText("维持目标 · 已暂停")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "恢复后续运行" }));
  expect(writes).toEqual([{ path: "/api/runtime/goals", body: { action: "resume", taskId: "task-a", expectedVersion: 8 } }]);
});

test("停止后续运行需明确确认，停止后不能原地恢复", { timeout: 12000 }, async () => {
  const { user, writes } = await continuation("paused");
  await user.click(screen.getByRole("button", { name: "停止后续运行" }));
  expect(await screen.findByText("停止后无法恢复该授权，将请求暂停关联任务，请核对在途结果。")).toBeTruthy();
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "确认停止" }));
  expect(writes).toEqual([{ path: "/api/runtime/goals", body: { action: "stop", taskId: "task-a", expectedVersion: 8 } }]);
  cleanup();
  await continuation("stopped");
  expect(screen.getByText("维持目标 · 已停止")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "恢复后续运行" })).toBeNull();
});

async function unknownJob() {
  const value = research();
  value.autonomy!.jobId = "original";
  const activity = { jobId: "original", activityId: "op", attemptId: "run-2", attempt: 2, startedAt: stamp };
  value.autonomy!.jobActivities = [
    { ...activity, kind: "job", status: "cancelled" },
    { ...activity, kind: "tool", activityId: "tool", attemptId: "step-2", status: "unknown" },
  ];
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") writes.push({ path, body: JSON.parse(String(init.body)) });
    return Response.json({ ok: true, taskId: value.id, version: 8, money: { status: "none" } });
  });
  const { user } = await details({ ...value, serviceGeneration: 4 });
  await user.click(screen.getByRole("button", { name: "用量和回执" }));
  return { user, writes };
}

test("登记未知外部影响的凭据引用须绑定原作业尝试，不提供普通继续或暗示已经成功", { timeout: 12000 }, async () => {
  const { user, writes } = await unknownJob();
  const review = await screen.findByLabelText("核对外部影响");
  expect(review.textContent).toContain("原作业 original · 尝试 run-2");
  expect(screen.queryByRole("button", { name: "继续" })).toBeNull();
  const submit = screen.getByRole("button", { name: "登记凭据" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  await user.type(screen.getByLabelText("公开凭据引用"), "ref-4");
  expect(writes).toHaveLength(0);
  await user.click(submit);
  expect(await screen.findByText("已登记引用，外部影响仍待核对。")).toBeTruthy();
  expect(writes).toEqual([{ path: "/api/tasks/task-a/commands", body: {
    type: "retry", jobReview: { decision: "record", jobId: "original", attemptId: "run-2", evidence: "ref-4" },
    expectedGeneration: 4, idempotencyKey: expect.any(String),
  } }]);
});

test("放弃原作业不重试也不抹去影响未知的事实", { timeout: 12000 }, async () => {
  const { user, writes } = await unknownJob();
  await user.click(screen.getByRole("button", { name: "放弃原作业" }));
  expect(await screen.findByText("仅放弃原作业，不会撤销已经发生的外部影响。")).toBeTruthy();
  expect(writes).toEqual([]);
  await user.click(screen.getByRole("button", { name: "确认放弃" }));
  expect(await screen.findByText("已放弃原作业，外部影响仍待核对。")).toBeTruthy();
  expect(writes).toEqual([{ path: "/api/tasks/task-a/commands", body: {
    type: "retry", jobReview: { decision: "abandon", jobId: "original", attemptId: "run-2" },
    expectedGeneration: 4, idempotencyKey: expect.any(String),
  } }]);
});

test("明确接受风险后重新规划，绑定原尝试且不会复投原命令", { timeout: 12000 }, async () => {
  const { user, writes } = await unknownJob();
  await user.click(screen.getByRole("button", { name: "重新规划" }));
  expect(await screen.findByText("原操作可能已生效。继续将重新规划，执行新计划前仍需授权。")).toBeTruthy();
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "接受风险并重新规划" }));
  expect(await screen.findByText("已请求重新规划，等待新计划。")).toBeTruthy();
  expect(writes).toEqual([{ path: "/api/tasks/task-a/commands", body: {
    type: "retry", jobReview: { decision: "replan", jobId: "original", attemptId: "run-2", acceptRisk: true },
    expectedGeneration: 4, idempotencyKey: expect.any(String),
  } }]);
});

test("单任务追加轮次只发起本次审批，无共享轮次或自动继续", { timeout: 12000 }, async () => {
  const { writes, user } = await adjustBudget();
  expect(screen.getAllByRole("radio", { name: /最大轮次/ })).toHaveLength(1);
  await user.click(screen.getByRole("radio", { name: "本任务 · 最大轮次 · 上限 10" }));
  await user.type(screen.getByLabelText("新上限"), "16");
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "申请追加" }));
  expect(await screen.findByText("已申请，请在当前任务单独审批。")).toBeTruthy();
  expect(writes).toEqual([{ path: "/api/runtime/tasks/task-a/budget", body: {
    action: "requestIncrease", expectedVersion: 8, field: "maxCycles", limit: 16,
  } }]);
});

test("轮次下调只接收一至一千内的整数，单项更新后仍暂停", { timeout: 12000 }, async () => {
  const { writes, user } = await adjustBudget();
  await user.click(screen.getByRole("radio", { name: "本任务 · 最大轮次 · 上限 10" }));
  const input = screen.getByLabelText("新上限");
  for (const invalid of ["0", "1001", "7.5"]) {
    await user.type(input, invalid);
    const confirm = screen.getByRole("button", { name: /确认下调|申请追加/ }) as HTMLButtonElement;
    expect(confirm.disabled, invalid).toBe(true);
    await user.clear(input);
  }
  await user.type(input, "7");
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "确认下调" }));
  expect(await screen.findByText("预算已下调，请核对后继续。")).toBeTruthy();
  expect(writes).toEqual([{ path: "/api/runtime/tasks/task-a/budget", body: {
    action: "reduce", expectedVersion: 8, field: "maxCycles", limit: 7,
  } }]);
});

test("关联任务只允许下调本任务预算，不能追加或申请共享扩额", { timeout: 12000 }, async () => {
  const value = research();
  value.autonomy!.origin = { kind: "branch", parentTaskId: "parent-3", rootTaskId: "first-1", ordinal: 2 };
  const { writes, user } = await adjustBudget(value);
  expect(screen.queryByRole("radio", { name: /全局共享/ })).toBeNull();
  expect(screen.getByText("关联任务仅可下调本任务额度。")).toBeTruthy();
  await user.click(screen.getByRole("radio", { name: "本任务 · 最大轮次 · 上限 10" }));
  const input = screen.getByLabelText("新上限");
  await user.type(input, "20");
  expect(screen.queryByRole("button", { name: "申请追加" })).toBeNull();
  const submit = screen.getByRole("button", { name: "确认下调" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  await user.clear(input);
  await user.type(input, "8");
  await user.click(submit);
  expect(writes).toEqual([{ path: "/api/runtime/tasks/task-a/budget", body: {
    action: "reduce", expectedVersion: 8, field: "maxCycles", limit: 8,
  } }]);
});
