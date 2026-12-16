/* 管理单个工作区的任务切换，丢弃过期的事件与请求
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
// 单任务视图：对话加载、发送指令与事件流订阅。
// 流式增量来自网关 SSE，历史消息来自 /api/tasks/:id/conversation。
// 事件到状态的归约逻辑在 lib/taskEvents.ts，本 hook 只编排。

import { useCallback, useEffect, useReducer, useRef } from "react";
import type { WorkspaceClient } from "../lib/gateway";
import { approvalFromIntervention, type ApprovalCard } from "../lib/approvals";
import {
  initialTaskView,
  taskViewReducer,
  type TaskViewState,
  type TaskViewAction,
} from "../lib/taskEvents";
import type { TaskCommand, TaskState } from "../lib/types";

export interface UseTaskResult extends TaskViewState {
  openTask: (task: TaskState) => Promise<void>;
  closeTask: () => void;
  sendPrompt: (text: string) => Promise<void>;
  abort: () => Promise<void>;
  retry: () => Promise<void>;
  reconnect: () => Promise<void>;
  setModel: (provider: string, modelId: string) => Promise<void>;
  resolveApproval: (requestId: string, decision: "approve" | "reject", value?: string) => Promise<void>;
  refreshConversation: () => Promise<void>;
}

function useTaskStream(client: WorkspaceClient | null) {
  const [state, dispatch] = useReducer(taskViewReducer, undefined, initialTaskView);

  const taskRef = useRef<TaskState | null>(state.task);
  taskRef.current = state.task;
  const unsubscribeRef = useRef<(() => void) | null>(null);

  const epoch = useRef(0);
  const alive = useRef(true);
  const detach = useCallback(() => {
    epoch.current++;
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
    taskRef.current = null;
  }, []);

  const refreshConversation = useCallback(async () => {
    const c = client;
    const current = taskRef.current;
    if (!c || !current) return;
    const version = epoch.current;
    try {
      const messages = await c.loadTaskConversation(current.id);
      if (version === epoch.current) dispatch({ type: "conversation", messages });
    } catch (e) {
      if (version === epoch.current) dispatch({ type: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }, [client]);

  /** 建立任务事件流；重连时由服务端按 Last-Event-ID 补发，再拉一次对话兜底。 */
  const subscribeStream = useCallback(
    (c: WorkspaceClient, taskId: string) => {
      unsubscribeRef.current?.();
      const token = ++epoch.current;
      unsubscribeRef.current = c.subscribeTaskEvents(
        taskId,
        (event) => {
          if (token === epoch.current && (!event.taskId || event.taskId === taskId)) {
            dispatch({ type: "stream-event", event });
          }
        },
        (connected) => {
          if (token !== epoch.current) return;
          dispatch({ type: "stream-connected", connected });
          if (connected) void refreshConversation();
        },
      );
    },
    [refreshConversation],
  );

  const openTask = useCallback(
    async (next: TaskState) => {
      const c = client;
      if (!alive.current) return;
      if (!c) {
        dispatch({ type: "error", message: "网关未配置" });
        return;
      }
      detach();
      taskRef.current = next;
      dispatch({ type: "open", task: next });
      const version = epoch.current;
      try {
        const [conversation, interventions] = await Promise.all([
          c.loadTaskConversation(next.id),
          c.loadTaskInterventions(next.id),
        ]);
        if (version !== epoch.current) return;
        dispatch({ type: "conversation", messages: conversation });
        dispatch({
          type: "interventions",
          approvals: interventions
            .filter((item) => item.status === "pending")
            .map((item) => approvalFromIntervention(item))
            .filter((item): item is ApprovalCard => item !== null),
        });
      } catch (e) {
        if (version === epoch.current) dispatch({ type: "error", message: e instanceof Error ? e.message : String(e) });
      }
      if (version === epoch.current) subscribeStream(c, next.id);
    },
    [client, detach, subscribeStream],
  );

  const closeTask = useCallback(() => {
    detach();
    dispatch({ type: "close" });
  }, [detach]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; detach(); };
  }, [detach]);

  return { state, dispatch, taskRef, epoch, refreshConversation, subscribeStream, openTask, closeTask };
}

export function useTask(client: WorkspaceClient | null): UseTaskResult {
  const { state, dispatch, taskRef, epoch, refreshConversation, subscribeStream, openTask, closeTask } = useTaskStream(client);

  const command = async (request: TaskCommand, result?: TaskViewAction) => {
    const target = taskRef.current;
    if (!client || !target) return;
    const version = epoch.current;
    try {
      await client.sendTaskCommand(target.id, request);
      if (result && version === epoch.current) dispatch(result);
    } catch (e) {
      if (version === epoch.current) dispatch({ type: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };

  const sendPrompt = async (text: string) => {
    if (!client || !taskRef.current || !text.trim()) return;
    dispatch({
      type: "user-message",
      message: { id: "user-" + Date.now(), role: "user", content: text, timestamp: new Date().toISOString() },
    });
    await command({ type: "prompt", message: text });
  };

  const reconnect = useCallback(async () => {
    const target = taskRef.current;
    if (!client || !target) return;
    dispatch({ type: "retry-start" });
    subscribeStream(client, target.id);
    await refreshConversation();
  }, [client, taskRef, subscribeStream, refreshConversation]);

  const resolveApproval: UseTaskResult["resolveApproval"] = async (requestId, decision, value) => {
    const target = taskRef.current;
    if (!client || !target) return;
    dispatch({ type: "resolve-approval", requestId });
    const version = epoch.current;
    try {
      await client.resolveIntervention(target.id, requestId, decision, value);
    } catch (e) {
      if (version !== epoch.current) return;
      void openTask(target);
      dispatch({ type: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };

  return {
    ...state, openTask, closeTask, sendPrompt, reconnect, resolveApproval, refreshConversation,
    abort: () => command({ type: "abort" }, { type: "abort" }),
    retry: () => {
      dispatch({ type: "retry-start" });
      return command({ type: "retry" });
    },
    setModel: (provider, modelId) => command({ type: "setModel", provider, modelId },
      { type: "set-model", provider, modelId }),
  };
}
