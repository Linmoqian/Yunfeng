/* 工作区快照、连接状态与会话选择组装。
 * 兼容完整任务更新与独立的标题变更事件。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  loadLegacySessions,
  loadModelCatalog,
  loadTask,
  loadTasks,
  renameTask,
  sendTaskCommand,
  subscribeTaskSummary,
  type ModelCatalog,
  type ModelSelection,
  type TaskState,
  type TaskStreamEvent,
} from "../../services/taskService";
import {
  selectMostRecentActiveTask,
  sessionToLegacySummary,
  taskToSummary,
  type TaskSummary,
} from "../../features/workbench/taskPresentation";
import { useThemeMode } from "../../theme/ThemeProvider";
import {
  getInitialSelection,
  workbenchActions,
} from "../../store/workbenchSlice";
import { useAppDispatch, useAppSelector } from "../../store";
import { WorkspaceView } from "../../features/workbench/components/WorkspaceView";
import "./workbench.css";

function isTaskStateLike(value: unknown): value is TaskState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.id === "string" && typeof candidate.sessionId === "string" && typeof candidate.status === "string";
}

function taskChange(event: TaskStreamEvent) {
  const { taskId, data, seq } = event;
  if (event.type !== "task_updated" || !taskId) return;
  if (isTaskStateLike(data) && data.id === taskId) return workbenchActions.taskUpdated(data);
  const title = (data as { title?: string } | undefined)?.title;
  if (typeof title === "string" && title.trim() && typeof seq === "number") {
    return workbenchActions.titleUpdated({ id: taskId, title, seq });
  }
}

const taskSummaryFields = ["status", "title", "created", "imported", "forkOf", "pendingApprovalIds"];

function taskSummaryChanged(event: TaskStreamEvent, applied: boolean) {
  if (event.type === "approval_requested" || event.type === "approval_resolved") return true;
  const payload = event.data;
  // 仅改名的事件已含完整标题，立即回读可能用旧快照覆盖刚收到的名称。
  if (applied && Object.keys(payload ?? {}).length === 1) return false;
  return event.type === "task_updated" && Boolean(payload && typeof payload === "object"
    && taskSummaryFields.some((key) => key in payload));
}

function actionableConnectionError(error: string | null): string | null {
  if (!error || /HTTP\s+(502|503|504)|Failed to fetch|Load failed|NetworkError|fetch failed|网络连接|网络中断/i.test(error)) return null;
  return error;
}

function preserveTaskView(previous: URLSearchParams, params: URLSearchParams) {
  const view = previous.get("view");
  if (!params.has("task") || previous.get("task") !== params.get("task")) return;
  if (view === "cad" || view === "bio" || view === "embedded") params.set("view", view);
  if (view === "embedded") {
    for (const field of ["node", "program"]) if (previous.has(field)) params.set(field, previous.get(field)!);
  }
}

export function WorkbenchPage() {
  const dispatch = useAppDispatch();
  const { setMode, mode: themeMode } = useThemeMode();
  const initialTaskResolved = useRef(false);
  const snapshotRequest = useRef<AbortController | null>(null);

  const tasks = useAppSelector((state) => state.workbench.tasks);
  const sessions = useAppSelector((state) => state.workbench.sessions);
  const currentTaskId = useAppSelector((state) => state.workbench.currentTaskId);
  const currentSessionId = useAppSelector((state) => state.workbench.currentSessionId);
  const connectionState = useAppSelector((state) => state.workbench.connectionState);
  const loadError = useAppSelector((state) => state.workbench.loadError);
  const search = useAppSelector((state) => state.workbench.search);
  const projectFilter = useAppSelector((state) => state.workbench.projectFilter);
  const archivedFilter = useAppSelector((state) => state.workbench.archivedFilter);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftTask, setDraftTask] = useState(false);
  const [initialMessage, setInitialMessage] = useState<{ taskId: string; text: string } | null>(null);
  const [modelCatalog, setModelCatalog] = useState<ModelCatalog>({ models: [], defaultModel: null, thinkingLevels: {}, thinkingLevelPins: {} });
  const [modelLoading, setModelLoading] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [modelReloadKey, setModelReloadKey] = useState(0);
  const [modelSelection, setModelSelection] = useState<ModelSelection | null>(() => {
    const storedModel = window.localStorage.getItem("yunfeng-model");
    if (!storedModel) return null;
    try {
      const parsed = JSON.parse(storedModel) as Partial<ModelSelection>;
      return parsed.provider && parsed.modelId ? { provider: parsed.provider, modelId: parsed.modelId } : null;
    } catch {
      return null;
    }
  });

  // 初始深链接选择（URL ?task / ?session）
  useEffect(() => {
    const { taskId, sessionId } = getInitialSelection();
    if (taskId) dispatch(workbenchActions.selectTask(taskId));
    else if (sessionId) dispatch(workbenchActions.selectSession(sessionId));
  }, [dispatch]);

  const currentTask = currentTaskId ? tasks.find((task) => task.id === currentTaskId) ?? null : null;
  const currentSession = currentSessionId ? sessions.find((session) => session.id === currentSessionId) ?? null : null;

  const allSummaries = useMemo(() => {
    const taskSummaries = tasks.map(taskToSummary);
    const legacySummaries = sessions
      .filter((session) => !tasks.some((task) => task.sessionId === session.id))
      .map(sessionToLegacySummary);
    return [...taskSummaries, ...legacySummaries];
  }, [sessions, tasks]);

  const filteredSummaries = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return allSummaries.filter((task) => {
      if (projectFilter && task.projectName !== projectFilter) return false;
      if (archivedFilter === "archived" && task.section !== "archived") return false;
      if (archivedFilter === "active" && task.section === "archived") return false;
      if (needle) {
        return (
          task.title.toLowerCase().includes(needle) ||
          task.currentAction.toLowerCase().includes(needle) ||
          task.cwd.toLowerCase().includes(needle)
        );
      }
      return true;
    });
  }, [allSummaries, archivedFilter, projectFilter, search]);

  const modelCwd = currentTask?.cwd || currentSession?.cwd || tasks.find((task) => task.cwd)?.cwd;

  const refreshSnapshot = useCallback(async () => {
    snapshotRequest.current?.abort();
    const controller = new AbortController();
    snapshotRequest.current = controller;
    setSnapshotLoading(true);
    try {
      const [taskResult, legacySessions] = await Promise.all([
        loadTasks({ limit: 500 }, controller.signal),
        loadLegacySessions(controller.signal),
      ]);
      if (controller.signal.aborted) return;
      setSnapshotError(null);
      dispatch(workbenchActions.snapshot({ tasks: taskResult.tasks, sessions: legacySessions }));
      if (!initialTaskResolved.current) {
        const initialSelection = getInitialSelection();
        initialTaskResolved.current = true;
        if (!initialSelection.taskId && !initialSelection.sessionId) {
          const recentTask = selectMostRecentActiveTask(taskResult.tasks);
          if (recentTask) dispatch(workbenchActions.selectTask(recentTask.id));
        }
      }
      dispatch(workbenchActions.connection({ state: "connected", error: null }));
    } catch (error) {
      if (controller.signal.aborted) return;
      setSnapshotError(error instanceof Error ? error.message : "任务状态暂时无法读取");
      dispatch(workbenchActions.connection({
        state: "offline",
        error: error instanceof Error ? error.message : "任务状态暂时无法读取",
      }));
    } finally {
      if (!controller.signal.aborted) setSnapshotLoading(false);
    }
  }, [dispatch]);

  useTaskSubscription(refreshSnapshot, snapshotRequest);

  useEffect(() => {
    if (!snapshotError || snapshotLoading) return;
    const timer = setTimeout(() => { void refreshSnapshot(); }, 5000);
    return () => clearTimeout(timer);
  }, [snapshotError, snapshotLoading, refreshSnapshot]);

  // 同步 URL 深链接
  useEffect(() => {
    const previous = new URLSearchParams(window.location.search);
    if (snapshotLoading && !currentTaskId && previous.has("task")) return;
    const params = new URLSearchParams();
    if (currentTaskId) params.set("task", currentTaskId);
    if (currentSessionId) params.set("session", currentSessionId);
    preserveTaskView(previous, params);
    const next = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
    if (window.location.pathname + window.location.search !== next) {
      window.history.replaceState(null, "", next);
    }
  }, [currentTaskId, currentSessionId, snapshotLoading]);

  // popstate：浏览器前进后退恢复选择
  useEffect(() => {
    const onPopState = () => {
      const { taskId, sessionId } = getInitialSelection();
      if (taskId) dispatch(workbenchActions.selectTask(taskId));
      else if (sessionId) dispatch(workbenchActions.selectSession(sessionId));
      else {
        dispatch(workbenchActions.selectTask(null));
        dispatch(workbenchActions.selectSession(null));
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [dispatch]);


  // 模型目录：首屏即直达新对话输入框，因此无活动旧会话时也预读取默认模型。
  useEffect(() => {
    if (!settingsOpen && !currentTask && !draftTask && currentSession) return;
    const controller = new AbortController();
    setModelLoading(true);
    setModelError(null);
    void loadModelCatalog(modelCwd, controller.signal)
      .then((catalog) => {
        setModelCatalog(catalog);
        setModelSelection((current) => {
          if (current && catalog.models.some((model) => model.provider === current.provider && model.id === current.modelId)) {
            return current;
          }
          return catalog.defaultModel;
        });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setModelError(error instanceof Error ? error.message : "模型列表暂时无法读取");
      })
      .finally(() => setModelLoading(false));

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftTask, modelCwd, modelReloadKey, currentTask?.id, settingsOpen]);

  async function handleRename(taskId: string, name: string) {
    const updated = await renameTask(taskId, name);
    dispatch(workbenchActions.taskUpdated(updated));
  }

  async function handleArchive(taskId: string) {
    await sendTaskCommand(taskId, { type: "archive" });
    await refreshSnapshot();
  }

  function handleOpenTask(task: TaskSummary) {
    setDraftTask(false);
    setInitialMessage(null);
    if (task.isLegacy) {
      dispatch(workbenchActions.selectSession(task.sessionId));
    } else {
      dispatch(workbenchActions.selectTask(task.id));
    }
  }

  function handleOpenNewTask() {
    dispatch(workbenchActions.selectTask(null));
    dispatch(workbenchActions.selectSession(null));
    setInitialMessage(null);
    setDraftTask(true);
  }

  function handleModelChange(nextModel: ModelSelection | null) {
    setModelSelection(nextModel);
    if (nextModel) {
      window.localStorage.setItem("yunfeng-model", JSON.stringify(nextModel));
    } else {
      window.localStorage.removeItem("yunfeng-model");
    }
  }

  return (
    <WorkspaceView
      navigationLoading={snapshotLoading} navigationError={null}
      tasks={tasks} sessions={sessions} summaries={filteredSummaries} allSummaries={allSummaries}
      currentTaskId={currentTaskId} currentSessionId={currentSessionId}
      initialMessage={initialMessage} search={search}
      modelCatalog={modelCatalog} modelSelection={modelSelection}
      onSearch={(value) => dispatch(workbenchActions.search(value))}
      onOpen={handleOpenTask} onNew={handleOpenNewTask}
      onClear={() => {
        setDraftTask(false);
        dispatch(workbenchActions.selectTask(null));
        dispatch(workbenchActions.selectSession(null));
      }}
      onTaskUpdated={(task) => dispatch(workbenchActions.taskUpdated(task))}
      onTaskCreated={(task, text) => {
        setInitialMessage(text ? { taskId: task.id, text } : null);
        dispatch(workbenchActions.taskUpdated(task));
        dispatch(workbenchActions.selectTask(task.id));
        setDraftTask(false);
        void refreshSnapshot();
      }}
      onRename={handleRename} onArchive={handleArchive}
      onReopen={async (id) => { await sendTaskCommand(id, { type: "reopen" }); await refreshSnapshot(); }}
      archived={archivedFilter === "archived"} onArchivedChange={(value) => dispatch(workbenchActions.archived(value ? "archived" : "active"))}
      onSettings={() => setSettingsOpen(true)}
      notice={actionableConnectionError(snapshotError || loadError)}
      onReconnect={() => void refreshSnapshot()}
      settings={{
        open: settingsOpen, onClose: () => setSettingsOpen(false),
        themeMode, onThemeChange: setMode, modelSelection,
        modelOptions: modelCatalog.models, modelLoading, modelError,
        onModelChange: handleModelChange, onRetryModels: () => setModelReloadKey((value) => value + 1),
        connectionState,
      }}
    />
  );
}

function useTaskSubscription(refreshSnapshot: () => Promise<void>, snapshotRequest: React.RefObject<AbortController | null>) {
  const dispatch = useAppDispatch();
  useEffect(() => {
    void refreshSnapshot();
    const pending = new Map<string, number>();
    const reads = new Map<string, AbortController>();

    function cancelRead(taskId: string) {
      window.clearTimeout(pending.get(taskId));
      pending.delete(taskId);
      reads.get(taskId)?.abort();
      reads.delete(taskId);
    }

    function refreshTask(taskId: string) {
      cancelRead(taskId);
      // 审批与状态事件通常成对到达，合并后只回读该任务的权威快照。
      const timer = window.setTimeout(() => {
        pending.delete(taskId);
        const controller = new AbortController();
        reads.set(taskId, controller);
        void loadTask(taskId, controller.signal).then((task) => {
          if (!controller.signal.aborted) dispatch(workbenchActions.taskUpdated(task));
        }).catch(() => {
          // 保留上一条已知状态，连接恢复时会重取任务快照。
        }).finally(() => {
          if (reads.get(taskId) === controller) reads.delete(taskId);
        });
      }, 80);
      pending.set(taskId, timer);
    }

    const stop = subscribeTaskSummary(
      (event: TaskStreamEvent) => {
        // 任务快照只更新 tasks；sessions 由 refreshSnapshot 的 REST 结果独立维护，
        // 避免 SSE 连接/重连时用旧闭包覆盖旧会话列表。
        if (event.type === "task_snapshot" && Array.isArray(event.tasks)) {
          dispatch(workbenchActions.tasksSnapshot(event.tasks as TaskState[]));
          return;
        }
        const change = taskChange(event);
        if (change) dispatch(change);
        if (event.taskId && isTaskStateLike(event.data) && change) cancelRead(event.taskId);
        else if (event.taskId && taskSummaryChanged(event, Boolean(change))) refreshTask(event.taskId);
      },
      (connected) => {
        dispatch(workbenchActions.connection({ state: connected ? "connecting" : "offline" }));
        if (connected) void refreshSnapshot();
      },
    );
    return () => {
      stop();
      snapshotRequest.current?.abort();
      for (const taskId of new Set([...pending.keys(), ...reads.keys()])) cancelRead(taskId);
    };
  }, [dispatch, refreshSnapshot, snapshotRequest]);
}
