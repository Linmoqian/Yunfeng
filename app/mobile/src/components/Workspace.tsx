/* 协调项目导航、草稿、任务操作与会话生命周期
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useTask } from "@/hooks/useTask";
import { useTasks } from "@/hooks/useTasks";
import { useModels } from "@/hooks/useModels";
import { useApprovalNotifications, useTaskNotifications } from "@/hooks/useNotifications";
import type { WorkspaceClient } from "@/lib/gateway";
import type { TaskState } from "@/lib/types";
import { Sidebar, type Panel } from "./Sidebar";
import { NewTask, type Draft } from "./NewTask";
import { AppShell } from "./AppShell";
import { TaskActionSheet } from "./TaskActionSheet";
import { Toast } from "./Toast";

const ChatPanel = lazy(async () => ({ default: (await import("./ChatPanel")).ChatPanel }));

interface Props {
  computer: string;
  client: WorkspaceClient;
  online: boolean | null;
  notify: boolean;
  onPanel: (panel: Panel, creating?: boolean) => void;
  initialNew: boolean;
  setBack: Dispatch<SetStateAction<(() => void) | undefined>>;
  hidden: boolean;
}

function useWorkspace(props: Props) {
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [board, setBoard] = useState(false);
  const [creating, start] = useState(props.initialNew);
  const [action, setAction] = useState<TaskState | null>(null);
  const [toast, say] = useState<string | null>(null);
  const task = useTask(props.client);
  const tasks = useTasks(props.client, term);
  const models = useModels(props.client);
  const wasOnline = useRef(props.online);
  const closeTask = task.closeTask;
  const back = useCallback(() => { start(false); closeTask(); }, [closeTask]);
  const pick = (t: TaskState) => { start(false); void task.openTask(t); };
  const closeAction = useCallback(() => setAction(null), []);
  const hideBoard = useCallback(() => setBoard(false), []);
  const previous = action ? closeAction : creating || task.task ? back : board ? hideBoard : undefined;
  const { setBack } = props;
  useLayoutEffect(() => {
    setBack(() => previous);
    return () => setBack(undefined);
  }, [previous, setBack]);
  useTaskNotifications(tasks.tasks, props.notify && !term);
  useApprovalNotifications(task.approvals.length, task.approvals[0]?.title ?? null, props.notify);

  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    if (task.error) say(task.error);
  }, [task.error]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => say(null), 3000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    if (wasOnline.current === false && props.online) {
      say("连接已恢复");
      void tasks.refresh();
      void task.reconnect();
    }
    wasOnline.current = props.online;
  }, [props.online, task.reconnect, tasks.refresh]);

  const apply = async (run: () => Promise<unknown>) => {
    try {
      await run();
      void tasks.refresh();
    } catch (err) {
      say(err instanceof Error ? err.message : "操作失败");
    }
  };

  const sheet = action && <TaskActionSheet task={action} open onClose={closeAction}
    onRename={name => apply(async () => {
      const updated = await props.client.renameTask(action.id, name);
      if (task.task?.id === action.id) pick(updated);
    })}
    onArchive={() => apply(async () => {
      await props.client.sendTaskCommand(action.id, { type: "archive" });
      if (task.task?.id === action.id) back();
    })}
    onReopen={() => apply(() => props.client.sendTaskCommand(action.id, { type: "reopen" }))}
    onRetry={() => apply(async () => {
      await props.client.sendTaskCommand(action.id, { type: "retry" });
      pick({ ...action, status: "running" });
    })} />;
  return { query, setQuery, board, setBoard, creating, start, setAction, toast, say, task, tasks, models, back, pick, sheet };
}

export function Workspace(props: Props) {
  const w = useWorkspace(props);
  const [busy, setBusy] = useState(false);
  const [draft, change] = useState<Draft>({ cwd: "", message: "" });
  const [messages, setMessages] = useState<Record<string, string>>({});
  const current = w.task.task;
  const id = current?.id;
  const creation = useRef(0);
  useEffect(() => () => { creation.current++; }, []);
  useEffect(() => { if (!w.creating) { creation.current++; setBusy(false); } }, [w.creating]);
  const cancelPending = () => { creation.current++; setBusy(false); };
  const create = async (message: string) => {
    if (busy) return;
    w.say(null);
    const version = ++creation.current;
    setBusy(true);
    try {
      const model = draft.model;
      const task = await w.tasks.createTask(message, {
        cwd: draft.cwd || undefined, model: model && { provider: model.provider, modelId: model.id },
      });
      if (version !== creation.current) return;
      change({ cwd: "", message: "" });
      w.pick(task);
    } catch (err) {
      w.say(err instanceof Error ? err.message : "创建失败");
    } finally {
      if (version === creation.current) setBusy(false);
    }
  };

  const home = <Sidebar computer={props.computer} onPanel={props.onPanel}
    board={w.board} onBoard={value => { cancelPending(); w.back(); w.setBoard(value); }}
    tasks={w.tasks} activeId={id} query={w.query} onQuery={w.setQuery}
    onPick={task => { cancelPending(); w.pick(task); }} onMore={w.setAction}
    onNew={cwd => {
      if (busy) return;
      w.task.closeTask();
      change({ ...draft, cwd: cwd ?? draft.cwd });
      w.start(true);
    }} />;

  return <div className="workspace-body" hidden={props.hidden}>
    <AppShell board={w.board} home={home} page={w.creating ? "new" : id ?? ""}>
      {w.creating ? <NewTask computer={props.computer} draft={draft} change={change}
        folders={w.tasks.folders} models={w.models} busy={busy} send={create}
        back={() => { cancelPending(); w.back(); }} computers={() => props.onPanel("computers", true)} /> :
        current && <Suspense fallback={<p className="empty-hint">加载对话…</p>}>
          <ChatPanel task={w.task} models={w.models} online={props.online}
            onOpenTasks={w.back} onOpenTaskActions={() => w.setAction(current)}
            draft={messages[current.id] ?? ""}
            onDraft={text => setMessages(previous => ({ ...previous, [current.id]: text }))} />
        </Suspense>}
    </AppShell>
    {w.sheet}
    <Toast message={w.toast} />
  </div>;
}
