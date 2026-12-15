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
import { ChevronLeft } from "lucide-react";
import { TaskBoard } from "./TaskBoard";
import { AppShell } from "./AppShell";
import { TaskActionSheet } from "./TaskActionSheet";
import { Toast } from "./Toast";

const ChatPanel = lazy(async () => ({ default: (await import("./ChatPanel")).ChatPanel }));

interface Props {
  computer: string;
  demo: boolean;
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
  const initial = useRef(!props.initialNew);
  const [drawer, show] = useState(false);
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 760);
  useEffect(() => {
    const resize = () => {
      setNarrow(window.innerWidth <= 760);
      if (window.innerWidth > 760) show(false);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const [action, setAction] = useState<TaskState | null>(null);
  const [toast, say] = useState<string | null>(null);
  const task = useTask(props.client);
  const tasks = useTasks(props.client, term);
  const models = useModels(props.client);
  const wasOnline = useRef(props.online);
  const closeTask = task.closeTask;
  const pick = (t: TaskState) => {
    initial.current = false;
    start(false);
    show(false);
    setBoard(false);
    void task.openTask(t);
  };
  useEffect(() => {
    if (!initial.current || tasks.loading) return;
    if (tasks.tasks.length) pick(tasks.tasks[0]);
    else if (tasks.error) show(narrow);
    else { initial.current = false; start(true); }
  }, [tasks.loading, tasks.tasks, tasks.error]);
  const closeDrawer = useCallback(() => show(false), []);
  const closeAction = useCallback(() => setAction(null), []);
  const hideBoard = useCallback(() => setBoard(false), []);
  const previous = action ? closeAction : board ? hideBoard : drawer ? closeDrawer : undefined;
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
      if (task.task?.id === action.id) { closeTask(); start(true); show(narrow); }
    })}
    onReopen={() => apply(() => props.client.sendTaskCommand(action.id, { type: "reopen" }))}
    onRetry={() => apply(async () => {
      await props.client.sendTaskCommand(action.id, { type: "retry" });
      pick({ ...action, status: "running" });
    })} />;
  return { query, setQuery, board, setBoard, creating, start, setAction, toast, say, task, tasks, models, drawer, show, narrow, initial, pick, sheet };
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

  const chooseTask = (row: TaskState) => {
    cancelPending();
    if (row.id === id) { w.show(false); w.setBoard(false); }
    else w.pick(row);
  };
  const home = <Sidebar computer={props.computer} onPanel={props.onPanel}
    demo={props.demo} online={props.online} onBoard={() => w.setBoard(true)}
    tasks={w.tasks} activeId={id} query={w.query} onQuery={w.setQuery}
    onPick={chooseTask} onMore={w.setAction}
    onNew={cwd => {
      if (busy) return;
      w.initial.current = false;
      w.show(false);
      w.setBoard(false);
      w.task.closeTask();
      change({ ...draft, cwd: cwd ?? draft.cwd });
      w.start(true);
    }} />;

  return <div className="workspace-body" hidden={props.hidden}>
    <AppShell home={home} narrow={w.narrow} open={w.drawer} change={w.show}>
      {!current && !w.creating && !w.tasks.error ? <p className="empty-hint">加载会话…</p> :
        !current ? <NewTask computer={props.computer} draft={draft} change={change}
        folders={w.tasks.folders} models={w.models} busy={busy} send={create}
        open={() => w.show(true)} demo={props.demo} files={() => props.onPanel("files")} terminal={() => props.onPanel("terminal")} computers={() => props.onPanel("computers", true)} /> :
        <Suspense fallback={<p className="empty-hint">加载对话…</p>}>
          <ChatPanel key={id} computer={props.computer} demo={props.demo} files={() => props.onPanel("files")} terminal={() => props.onPanel("terminal")} task={w.task} models={w.models} online={props.online}
            onOpenTasks={() => w.show(true)} onOpenTaskActions={() => w.setAction(current)}
            draft={messages[current.id] ?? ""}
            onDraft={text => setMessages(previous => ({ ...previous, [current.id]: text }))} />
        </Suspense>}
    </AppShell>
    {w.board && <div className="board-page">
      <header><button className="icon-button" title="返回侧栏" onClick={() => w.setBoard(false)}>
        <ChevronLeft size={20} /></button>看板 · {props.computer}{props.demo && " · 演示数据"}
        {w.tasks.more && <button onClick={w.tasks.loadMore}>加载更多</button>}
      </header>
      <TaskBoard tasks={w.tasks.tasks} onPick={chooseTask} onMore={w.setAction} />
    </div>}
    {w.sheet}
    <Toast message={w.toast} />
  </div>;
}
