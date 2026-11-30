/* 验证看板从真实任务字段派生审批列、进展和移动边界。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { afterEach, expect, test, vi } from "vitest";
import { adapterListTasks, adapterMoveTask } from "../src/features/taskboard/yunfengAdapter";

afterEach(() => vi.unstubAllGlobals());

test("将运行中的待决审批归入等我处理，并保留已结束任务的状态", async () => {
  const source = {
    cwd: "/review/project",
    currentAction: "运行训练对照",
    attentionReason: "等待确认补充实验预算",
    createdAt: "2026-11-30T01:00:00Z",
    updatedAt: "2026-11-30T02:00:00Z",
    title: "训练对照",
    pendingApprovalIds: ["approval-1"],
  };
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ tasks: [
    { ...source, id: "running-with-approval", status: "running" },
    { ...source, id: "running", status: "running", pendingApprovalIds: [] },
    { ...source, id: "completed", status: "completed" },
  ] })));
  vi.stubGlobal("fetch", fetch);

  const [pending, running, completed] = await adapterListTasks("local");
  expect(pending).toMatchObject({
    status: "in_review",
    approvalPending: true,
    description: "等待确认补充实验预算",
  });
  expect(running).toMatchObject({ status: "in_progress", approvalPending: false, description: "运行训练对照" });
  expect(completed).toMatchObject({ status: "done", approvalPending: false });
  await expect(adapterMoveTask(pending, "done")).rejects.toThrow("请先在任务对话中处理审批");
  expect(fetch).toHaveBeenCalledTimes(1);
});
