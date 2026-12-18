/* 会话恢复工具调用、结果和实时回执，不重复显示或推断结果。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { ConversationLog, normalizeConversationMessages } from "../src/features/workbench/components/ConversationLog";

afterEach(cleanup);
test("从历史消息恢复调用顺序、参数、失败结果，并与实时回执去重", async () => {
  const items = normalizeConversationMessages([
    { id: "u", role: "user", content: [{ type: "text", text: "开始" }] },
    { id: "a", role: "assistant", content: [{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "echo test" } }] },
    { id: "r", role: "toolResult", toolCallId: "call-1", content: [{ type: "text", text: "超时" }], isError: true, durationMs: 1200 },
    { id: "b", role: "assistant", content: [{ type: "text", text: "执行结束" }] },
    { id: "c", role: "assistant", content: [{ type: "toolCall", id: "call-2", name: "read", arguments: { path: "a.txt" } }] },
  ]);
  expect(items.map((item) => item.id)).toEqual(["u", "a", "b", "c"]);
  expect(items[1].toolCalls?.[0]).toMatchObject({ outcome: "failed", elapsedMs: 1200, result: "超时" });
  expect(items[3].toolCalls?.[0].outcome).toBe("unknown");
  render(<ConversationLog items={items} toolCalls={[{ callId: "call-1", name: "bash" }]} loading={false} running={false} streamStatus="idle" approvals={[]} streamError={null} busyCommand={null} hasTask showThinking={false} onCopy={vi.fn()} onFork={vi.fn()} onResend={vi.fn()} onApproval={vi.fn()} />);
  const log = screen.getByRole("log");
  expect(within(log).getAllByRole("region", { name: "工具调用反馈" })).toHaveLength(2);
  expect(log.textContent?.indexOf("终端")).toBeLessThan(log.textContent?.indexOf("执行结束") ?? 0);
  expect(screen.getByText("结果待核对")).toBeTruthy();
  expect(screen.queryByText("超时")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /终端.*失败/ }));
  expect(screen.getByText("超时")).toBeTruthy();
  expect(screen.getByText(/echo test/)).toBeTruthy();
});

test("恢复已确认修改的 Pi 差异并以项目相对路径显示", async () => {
  const items = normalizeConversationMessages([
    { role: "assistant", content: [{ type: "toolCall", id: "edit-1", name: "edit", arguments: { path: "D:/shop/src/cart.ts" } }] },
    { role: "toolResult", toolCallId: "edit-1", isError: false, content: [{ type: "text", text: "已写入" }], details: { firstChangedLine: 12, diff: "-12 oldCount\n+12 newCount" } },
  ]);
  render(<ConversationLog items={items} cwd="D:/shop" toolCalls={[]} loading={false} streamStatus="idle" approvals={[]} streamError={null} busyCommand={null} hasTask showThinking={false} onCopy={vi.fn()} onFork={vi.fn()} onResend={vi.fn()} onApproval={vi.fn()} />);
  const row = screen.getByRole("button", { name: /修改 src\/cart.ts 第 12 行/ });
  expect(screen.queryByLabelText("代码改动")).toBeNull();
  await userEvent.click(row);
  expect(within(screen.getByLabelText("代码改动")).getByText("newCount")).toBeTruthy();
});

test("只收拢确认结束的开发轮，保留总结、失败计数和执行中的工具", async () => {
  const items = normalizeConversationMessages([
    { id: "user-1", role: "user", content: "调整结算门槛" },
    { id: "step-1", role: "assistant", stopReason: "toolUse", content: [
      { type: "text", text: "准备调整结算配置" },
      { type: "toolCall", id: "edit-closed", name: "edit", arguments: { path: "D:/shop/src/cart.ts" } },
      { type: "toolCall", id: "test-closed", name: "bash", arguments: { command: "npm test" } },
    ] },
    { role: "toolResult", toolCallId: "edit-closed", isError: false, content: "已写入", details: { firstChangedLine: 12, diff: "-12 oldCount\n+12 newCount" } },
    { role: "toolResult", toolCallId: "test-closed", isError: true, content: "测试退出" },
    { id: "reply-1", role: "assistant", stopReason: "stop", content: [{ type: "text", text: "已调整结算门槛，测试需要复查。" }] },
    { id: "user-2", role: "user", content: "复查测试" },
    { id: "step-2", role: "assistant", stopReason: "toolUse", content: [
      { type: "toolCall", id: "read-current", name: "read", arguments: { path: "src/cart.test.ts" } },
    ] },
  ]);
  render(<ConversationLog items={items} cwd="D:/shop" toolCalls={[{ callId: "read-current", name: "read" }]} loading={false} running streamStatus="streaming" approvals={[]} streamError={null} busyCommand={null} hasTask showThinking={false} onCopy={vi.fn()} onFork={vi.fn()} onResend={vi.fn()} onApproval={vi.fn()} />);

  const summary = screen.getByText("本轮执行").closest("summary");
  expect(summary?.textContent).toMatch(/1 个文件.*2 次工具调用.*1 次失败/);
  expect(summary?.closest("details")?.open).toBe(false);
  expect(screen.getByText("已调整结算门槛，测试需要复查。")).toBeTruthy();
  expect(screen.queryByText("准备调整结算配置")).toBeNull();
  expect(screen.queryByRole("button", { name: /修改 src\/cart.ts/ })).toBeNull();
  expect(screen.getByRole("button", { name: /读取 src\/cart.test.ts 运行中/ })).toBeTruthy();

  await userEvent.click(summary!);
  expect(await screen.findByText("准备调整结算配置")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: /修改 src\/cart.ts 第 12 行/ }));
  expect(within(screen.getByLabelText("代码改动")).getByText("newCount")).toBeTruthy();
});

test("收到了工具回执但没有最终回答的回合继续显示工具", () => {
  const items = normalizeConversationMessages([
    { role: "user", content: "运行测试" },
    { role: "assistant", stopReason: "toolUse", content: [
      { type: "text", text: "开始检查" },
      { type: "toolCall", id: "test-interrupted", name: "bash", arguments: { command: "npm test" } },
    ] },
    { role: "toolResult", toolCallId: "test-interrupted", isError: true, content: "测试退出" },
  ]);
  render(<ConversationLog items={items} toolCalls={[]} loading={false} running={false} streamStatus="idle" approvals={[]} streamError={null} busyCommand={null} hasTask showThinking={false} onCopy={vi.fn()} onFork={vi.fn()} onResend={vi.fn()} onApproval={vi.fn()} />);

  expect(screen.queryByText("本轮执行")).toBeNull();
  expect(screen.getByRole("button", { name: /终端.*失败/ })).toBeTruthy();
});

test("向上阅读时新回复不抢位置，回到底部后继续跟随", async () => {
  const props = { toolCalls: [], loading: false, running: true, streamStatus: "streaming" as const, approvals: [],
    streamError: null, busyCommand: null, hasTask: true, showThinking: false,
    onCopy: vi.fn(), onFork: vi.fn(), onResend: vi.fn(), onApproval: vi.fn() };
  const view = render(<ConversationLog {...props} items={[]} />);
  const log = screen.getByRole("log");
  Object.defineProperties(log, { scrollHeight: { value: 1600 }, clientHeight: { value: 400 } });
  log.scrollTop = 320;
  fireEvent.scroll(log);
  const items = normalizeConversationMessages([{ id: "r", role: "assistant", content: [{ type: "text", text: "新回复" }] }]);
  view.rerender(<ConversationLog {...props} items={items} />);
  expect(log.scrollTop).toBe(320);
  await userEvent.click(screen.getByRole("button", { name: "回到最新消息" }));
  expect(log.scrollTop).toBeGreaterThanOrEqual(1200);
  expect(screen.queryByRole("button", { name: "回到最新消息" })).toBeNull();
});
