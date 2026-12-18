/* 验证失败快照在刷新、重连后仍可处理，恢复运行后不残留告警。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { TaskAttention } from "../src/features/workbench/components/TaskAttention";
import { useTaskStream } from "../src/features/workbench/hooks/useTaskStream";
import type { TaskState, TaskStreamEvent } from "../src/services/taskService";

const api = vi.hoisted(() => ({ task: vi.fn(), conversation: vi.fn(), interventions: vi.fn(), subscribe: vi.fn() }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("../src/services/taskService", () => ({ loadTask: api.task, loadTaskConversation: api.conversation, loadSessionConversation: api.conversation, loadTaskInterventions: api.interventions, subscribeTaskEvents: api.subscribe }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

test("没有历史错误事件也显示持久失败原因，重连不清除，恢复运行后隐藏", async () => {
  const task = { id: "t", sessionId: "s", status: "failed", lastEventSeq: 20,
    attentionReason: "No API key found for the selected model.", updatedAt: "2026-10-28" } as TaskState;
  let receive!: (event: TaskStreamEvent) => void;
  let connect!: (connected: boolean) => void;
  api.conversation.mockResolvedValue([]);
  api.interventions.mockResolvedValue([]);
  api.task.mockResolvedValue(task);
  api.subscribe.mockImplementation((_id, listener, connection) => { receive = listener; connect = connection; return vi.fn(); });
  const resend = vi.fn();
  function Page() {
    const stream = useTaskStream({ task, sessionId: "s", isDraft: false, isLegacy: false, onTaskUpdated: vi.fn() });
    return stream.activeTask && <TaskAttention task={stream.activeTask} canResend busy={false} onResend={resend} onEdit={() => {}} />;
  }
  render(<Page />);
  await waitFor(() => expect(api.conversation).toHaveBeenCalledOnce());
  expect(screen.getByText("模型未配置凭据")).toBeTruthy();
  act(() => { connect(false); connect(true); });
  await waitFor(() => expect(api.task).toHaveBeenCalledOnce());
  expect(screen.getByRole("region", { name: "需要你介入" })).toBeTruthy();
  expect(resend).not.toHaveBeenCalled();
  act(() => receive({ type: "task_updated", seq: 21, data: { status: "running", lastEventSeq: 21 } }));
  expect(screen.queryByRole("region", { name: "需要你介入" })).toBeNull();
});

test("恢复入口支持键盘，发送失败保留原因并显示操作错误", async () => {
  const resend = vi.fn().mockRejectedValue(new Error("服务暂时无法连接"));
  const edit = vi.fn();
  render(<TaskAttention task={{ status: "failed", attentionReason: "模型请求超时" } as TaskState} canResend busy={false} onResend={resend} onEdit={edit} />);
  const user = userEvent.setup();
  await user.tab(); await user.keyboard("{Enter}");
  await user.click(await screen.findByRole("button", { name: "补充说明" }));
  expect(edit).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "查看处理方式" }));
  const resendButton = await screen.findByRole("button", { name: "重新发送上一条" });
  resendButton.focus(); await user.keyboard("{Enter}");
  await waitFor(() => expect(screen.getByText("服务暂时无法连接")).toBeTruthy());
  expect(screen.getByTitle("模型请求超时")).toBeTruthy();
  expect(resend).toHaveBeenCalledOnce();
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "查看处理方式" }).getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "查看处理方式" }));
});
