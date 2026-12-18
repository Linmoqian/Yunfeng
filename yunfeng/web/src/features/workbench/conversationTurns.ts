/* 按用户指令归档已完成开发回合，保留最终回复和实时执行记录。
 * Created on 2026-12-01
 * @author: https://github.com/Linmoqian
 */
import type { ConversationItem } from "./conversationState";
import type { ToolCallInfo } from "./toolFeedback";

interface CompletedTurn {
  reply: ConversationItem;
  calls: ToolCallInfo[];
  steps: ConversationItem[];
}

export interface ConversationTurn {
  request?: ConversationItem;
  steps: ConversationItem[];
  completed?: CompletedTurn;
}

function completeTurn(turn: ConversationTurn): void {
  const reply = turn.steps.at(-1);
  if (!reply?.turnCompleted || reply.streaming || reply.toolCalls?.length) return;
  const calls = [...new Map(turn.steps.flatMap((item) => item.toolCalls ?? []).map((call) => [call.callId, call])).values()];
  if (!calls.length || calls.some((call) => !call.finishedAt || call.outcome === "unknown")) return;
  turn.completed = { reply, calls, steps: turn.steps.slice(0, -1) };
}

export function collectConversationTurns(items: ConversationItem[], allowLatestSummary: boolean): ConversationTurn[] {
  const turns: ConversationTurn[] = [];
  let turn: ConversationTurn = { steps: [] };
  for (const item of items) {
    if (item.role === "user") {
      if (turn.request || turn.steps.length) {
        completeTurn(turn);
        turns.push(turn);
      }
      turn = { request: item, steps: [] };
    } else {
      turn.steps.push(item);
    }
  }
  if (allowLatestSummary) completeTurn(turn);
  if (turn.request || turn.steps.length) turns.push(turn);
  return turns;
}
