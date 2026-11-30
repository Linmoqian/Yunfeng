/* 结构化回执回归：补发去重、乱序不回退、错误不折叠、技术输出不直出。
 * Created on 2026-12-01
 * @author: https://github.com/Linmoqian
 */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { reduceToolFeedback, settleToolFeedback } from "../src/features/workbench/toolFeedback";
import { ToolFeedback } from "../src/features/workbench/components/ToolFeedback";
import type { TaskStreamEvent } from "../src/services/taskService";
afterEach(cleanup);
const event = (type: string, seq: number, callId = "call", jobId = "job"): TaskStreamEvent => ({ type, seq, occurredAt: "2026-10-19T01:00:01Z", data: { callId, name: "read", jobId, startedAt: "2026-10-19T01:00:00Z", elapsedMs: 123 } });

test("结束事件先到或重复补发时不回退，更新不会覆盖输入，新作业清除旧回执", () => {
  let calls = reduceToolFeedback([], event("tool_finished", 2));
  expect(reduceToolFeedback(calls, event("tool_started", 1))).toBe(calls);
  expect(reduceToolFeedback(calls, event("tool_finished", 2))).toBe(calls);
  calls = reduceToolFeedback(calls, event("tool_started", 3, "second"));
  expect(calls).toHaveLength(2);
  calls = reduceToolFeedback(calls, { ...event("tool_updated", 4, "second"), data: { callId: "second", partialResult: "private-output" } });
  expect(calls[1].args).toBeUndefined(); expect(calls[1].result).toBe("private-output");
  calls = settleToolFeedback(calls, "2026-10-19T01:00:02Z");
  expect(calls[1].outcome).toBe("unknown");
  calls = reduceToolFeedback(calls, event("tool_started", 5, "next", "new-job"));
  expect(calls.map((call) => call.callId)).toEqual(["next"]);
});

test("工具回执保留错误状态，参数与结果只在展开后显示", async () => {
  render(<ToolFeedback calls={[
    { callId: "a", name: "read", finishedAt: "now", elapsedMs: 123, outcome: "succeeded", result: "private-output" },
    { callId: "b", name: "modify", finishedAt: "now", outcome: "failed" },
    { callId: "c", name: "terminal", finishedAt: "now", outcome: "cancelled" },
    { callId: "d", name: "horizon", finishedAt: "now", outcome: "unknown" },
  ]} />);
  expect(screen.getByText("失败")).toBeTruthy(); expect(screen.getByText("已取消")).toBeTruthy();
  expect(screen.getByText("结果待核对")).toBeTruthy();
  expect(screen.queryByText(/验收通过/)).toBeNull(); expect(screen.queryByText("private-output")).toBeNull();
  expect(screen.getByText("123 ms")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: /读取.*已完成/ }));
  expect(screen.getByText("private-output")).toBeTruthy();
});

test("最新的已确认修改自动展开，切换到写入回执时只展示写入内容", async () => {
  let calls = reduceToolFeedback([], { ...event("tool_started", 1), data: { callId: "call", name: "edit", args: { path: "D:/shop/src/Cart.tsx" } } });
  const { rerender } = render(<ToolFeedback calls={calls} cwd={"d:\\shop"} latestChangeId="call" />);
  expect(screen.getByText("src/Cart.tsx")).toBeTruthy();
  expect(screen.queryByLabelText("代码改动")).toBeNull();

  calls = reduceToolFeedback(calls, { ...event("tool_finished", 2), data: { callId: "call", name: "edit", result: { details: { diff: " 41 context\n-42   oldValue\n+42   newValue", firstChangedLine: 42 } } } });
  rerender(<ToolFeedback calls={calls} latestChangeId="call" />);
  expect(screen.getByText("第 42 行")).toBeTruthy();
  expect(screen.getByText("+1")).toBeTruthy();
  expect(screen.getByText("−1")).toBeTruthy();
  expect(screen.getByLabelText("代码改动").textContent).toContain("  newValue");

  rerender(<ToolFeedback calls={[...calls, { callId: "write", name: "write", finishedAt: "now", outcome: "succeeded", args: { path: "output.ts", content: "first\nsecond\n" } }]} latestChangeId="write" />);
  expect(screen.queryByLabelText("代码改动")).toBeNull();
  expect(screen.getByLabelText("写入内容").textContent).toContain("second");
  expect(screen.getByText("2 行")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: /修改.*第 42 行/ }));
  expect(screen.getByLabelText("代码改动")).toBeTruthy();
});
