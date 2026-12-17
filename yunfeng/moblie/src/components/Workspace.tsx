/* 协调项目导航、草稿、任务操作与会话生命周期
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useTask } from "@/hooks/useTask";
import { useTasks } from "@/hooks/useTasks";
import { useModels } from "@/hooks/useModels";
import { useTaskNotifications } from "@/hooks/useNotifications";
import { taskWrite, type WorkspaceClient } from "@/lib/gateway";
import type { TaskState } from "@/lib/types";
import { Sidebar, type Panel } from "./Sidebar";
import { NewTask, type Draft } from "./NewTask";
import type { DemoTeam } from "@/demo/team";
import { Collaboration, type View } from "./Collaboration";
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
  landing?: "new" | "team";
  team?: DemoTeam;
  setBack: Dispatch<SetStateAction<(() => void) | undefined>>;
  hidden: boolean;
}

function useWorkspace(props: Props) {
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [view, setView] = useState<View | null>(props.landing === "team" ? "team" : null);
  const [creating, start] = useState(props.landing === "new");
  const initial = useRef(!creating);
  const [drawer, show] = useState(props.landing === "team" && window.innerWidth <= 760);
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
    setView(null);
    void task.openTask(t);
  };
  useEffect(() => {
    if (!initial.current || tasks.loading) return;
    if (tasks.tasks.length) {
      initial.current = false;
      void task.openTask(tasks.tasks[0]);
    }
    else if (tasks.error) show(narrow);
    else { initial.current = false; start(true); }
  }, [tasks.loading, tasks.tasks, tasks.error]);
  const closeDrawer = useCallback(() => show(false), []);
  const closeAction = useCallback(() => setAction(null), []);
  const closeView = useCallback(() => setView(null), []);
  const previous = action ? closeAction : view ? closeView : drawer ? closeDrawer : undefined;
  const { setBack } = props;
  useLayoutEffect(() => {
    setBack(() => previous);
    return () => setBack(undefined);
  }, [previous, setBack]);
  useTaskNotifications(tasks.tasks, props.notify && !term);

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

  const sheet = action && <TaskActionSheet task={action} open offline={props.online !== true} onClose={closeAction}
    onRename={name => apply(async () => {
      const updated = await props.client.renameTask(action.id, name, taskWrite(action));
      if (task.task?.id === action.id) pick(updated);
    })}
    onArchive={() => apply(async () => {
      await props.client.sendTaskCommand(action.id, { type: "archive" }, taskWrite(action));
      if (task.task?.id === action.id) { closeTask(); start(true); show(narrow); }
    })}
    onReopen={() => apply(() => props.client.sendTaskCommand(action.id, { type: "reopen" }, taskWrite(action)))}
    onRetry={() => apply(async () => {
      await props.client.sendTaskCommand(action.id, { type: "retry" }, taskWrite(action));
      pick(action);
    })} />;
  return { query, setQuery, view, setView, creating, start, setAction, toast, say, task, tasks, models, drawer, show, narrow, initial, pick, sheet };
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
    if (row.id === id) { w.show(false); w.setView(null); }
    else w.pick(row);
  };
  const openView = (view: View) => {
    if (view === "team" && !props.team) props.onPanel("team");
    else w.setView(view);
  };
  const home = <Sidebar computer={props.computer} onPanel={props.onPanel}
    demo={props.demo} online={props.online} onView={openView}
    tasks={w.tasks} activeId={id} query={w.query} onQuery={w.setQuery}
    onPick={chooseTask} onMore={w.setAction}
    onNew={cwd => {
      if (busy) return;
      w.initial.current = false;
      w.show(false);
      w.setView(null);
      w.task.closeTask();
      change({ ...draft, cwd: cwd ?? draft.cwd });
      w.start(true);
    }} />;

  return <div className="workspace-body" hidden={props.hidden}>
    <AppShell covered={!!w.view} home={home} narrow={w.narrow} open={w.drawer} change={w.show}>
      {!current && !w.creating && !w.tasks.error ? <p className="empty-hint">加载会话…</p> :
        !current ? <NewTask computer={props.computer} draft={draft} change={change}
        folders={w.tasks.folders} models={w.models} busy={busy} offline={props.online !== true} send={create}
        open={() => w.show(true)} demo={props.demo} files={() => props.onPanel("files")} terminal={() => props.onPanel("terminal")} computers={() => props.onPanel("computers", true)} /> :
        <Suspense fallback={<p className="empty-hint">加载对话…</p>}>
          <ChatPanel key={id} computer={props.computer} demo={props.demo} files={() => props.onPanel("files")} terminal={() => props.onPanel("terminal")} task={w.task} models={w.models} online={props.online}
            onOpenTasks={() => w.show(true)} onOpenTaskActions={() => w.setAction(current)}
            draft={messages[current.id] ?? ""}
            onDraft={text => setMessages(previous => ({ ...previous, [current.id]: text }))} />
        </Suspense>}
    </AppShell>
    {w.view && <Collaboration view={w.view} onView={openView} onClose={() => w.setView(null)}
      computer={props.computer} team={props.team} tasks={w.tasks} query={w.query.trim()}
      onPick={chooseTask} onMore={w.setAction} />}
    {w.sheet}
    <Toast message={w.toast} />
  </div>;
}
