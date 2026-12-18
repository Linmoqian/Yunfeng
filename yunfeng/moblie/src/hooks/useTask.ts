/* 管理单个工作区的任务切换，丢弃过期的事件与请求
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
// 单任务视图：对话加载、发送指令与事件流订阅。
// 流式增量来自网关 SSE，历史消息来自 /api/tasks/:id/conversation。
// 事件到状态的归约逻辑在 lib/taskEvents.ts，本 hook 只编排。

import { useCallback, useEffect, useReducer, useRef } from "react";
import { taskWrite, type WorkspaceClient } from "../lib/gateway";
import { approvalFromIntervention, type ApprovalCard } from "../lib/approvals";
import {
  initialTaskView,
  taskViewReducer,
  type TaskViewState,
  type TaskViewAction,
} from "../lib/taskEvents";
import type { TaskCommand, TaskSnapshot, TaskState } from "../lib/types";

export interface UseTaskResult extends TaskViewState {
  openTask: (task: TaskState) => Promise<void>;
  closeTask: () => void;
  sendPrompt: (text: string) => Promise<boolean>;
  abort: () => Promise<void>;
  retry: () => Promise<void>;
  reconnect: () => Promise<void>;
  setModel: (provider: string, modelId: string) => Promise<void>;
  resolveApproval: (requestId: string, decision: "approve" | "reject", value?: string) => Promise<void>;
  refreshConversation: () => Promise<void>;
}

async function synchronize(
  client: WorkspaceClient, id: string, current: () => boolean, dispatch: (action: TaskViewAction) => void, info?: TaskSnapshot,
) {
  const [messages, interventions] = await Promise.all([client.loadTaskConversation(id), client.loadTaskInterventions(id)]);
  if (!current()) return;
  if (info) dispatch({ type: "open", task: { ...info.task, serviceGeneration: info.generation } });
  dispatch({ type: "conversation", messages });
  const approvals = interventions.filter(item => item.status === "pending")
    .map(approvalFromIntervention).filter((item): item is ApprovalCard => item !== null);
  dispatch({ type: "interventions", approvals });
}

function watchCurrent(
  client: WorkspaceClient, taskId: string, current: () => boolean, dispatch: (action: TaskViewAction) => void,
) {
  let revision = 0;
  let timer: ReturnType<typeof setTimeout>;
  const reload = async (version: number) => {
    try {
      const info = await client.loadTaskSnapshot!(taskId);
      if (current() && version === revision) {
        dispatch({ type: "progress", task: { ...info.task, serviceGeneration: info.generation } });
      }
    } catch {
      if (current() && version === revision) dispatch({ type: "error", message: "任务进展暂时无法核对" });
    }
  };
  const stop = client.watchTask!(taskId, {
    snapshot: info => synchronize(client, taskId, current, dispatch, info),
    event(event) {
      if (!current()) return;
      if (event.type !== "runtime_checkpoint") return dispatch({ type: "stream-event", event });
      clearTimeout(timer);
      const version = ++revision;
      timer = setTimeout(() => void reload(version), 150);
    },
    connected(connected) {
      if (!connected) { revision++; clearTimeout(timer); }
      if (current()) dispatch({ type: "stream-connected", connected });
    },
  });
  return () => { clearTimeout(timer); stop(); };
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

  /** 真实连接先核对快照和审批。演示电脑保留原有内存订阅。 */
  const subscribeStream = useCallback(
    (c: WorkspaceClient, taskId: string) => {
      unsubscribeRef.current?.();
      const token = ++epoch.current;
      const current = () => token === epoch.current;
      if (c.watchTask) {
        unsubscribeRef.current = watchCurrent(c, taskId, current, dispatch);
        return;
      }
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
      if (c.watchTask) return subscribeStream(c, next.id);
      const version = epoch.current;
      try {
        await synchronize(c, next.id, () => version === epoch.current, dispatch);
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
    if (!client || !target) return false;
    const version = epoch.current;
    try {
      await client.sendTaskCommand(target.id, request, taskWrite(target));
      if (result && version === epoch.current) dispatch(result);
      return version === epoch.current;
    } catch (e) {
      if (version === epoch.current) dispatch({ type: "error", message: e instanceof Error ? e.message : String(e) });
      return false;
    }
  };

  const sendPrompt = async (text: string) => {
    if (!text.trim()) return false;
    return command({ type: "prompt", message: text }, {
      type: "user-message",
      message: { id: "user-" + Date.now(), role: "user", content: text, timestamp: new Date().toISOString() },
    });
  };

  const reconnect = useCallback(async () => {
    const target = taskRef.current;
    if (!client || !target) return;
    dispatch({ type: "retry-start" });
    subscribeStream(client, target.id);
    if (!client.watchTask) await refreshConversation();
  }, [client, taskRef, subscribeStream, refreshConversation]);

  const resolveApproval: UseTaskResult["resolveApproval"] = async (requestId, decision, value) => {
    const target = taskRef.current;
    if (!client || !target) return;
    dispatch({ type: "resolve-approval", requestId });
    const version = epoch.current;
    try {
      await client.resolveIntervention(target.id, requestId, decision, value, taskWrite(target));
    } catch (e) {
      if (version !== epoch.current) return;
      void openTask(target);
      dispatch({ type: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };

  return {
    ...state, openTask, closeTask, sendPrompt, reconnect, resolveApproval, refreshConversation,
    abort: async () => { await command({ type: "abort" }, { type: "abort" }); },
    retry: async () => {
      dispatch({ type: "retry-start" });
      await command({ type: "retry" });
    },
    setModel: async (provider, modelId) => {
      await command({ type: "setModel", provider, modelId }, { type: "set-model", provider, modelId });
    },
  };
}
