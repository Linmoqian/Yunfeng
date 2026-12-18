/* 三栏与会话标签组装；已打开会话保持挂载，切换不打断流或清空草稿。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { App } from "antd";
import { loadTask, type ModelCatalog, type ModelSelection, type SessionSnapshot, type TaskState } from "../../../services/taskService";
import { sessionToLegacySummary, taskToSummary, type TaskSummary } from "../taskPresentation";
import { useWorkspaceTabs, type WorkspaceTab } from "../hooks/useWorkspaceTabs";
import { useTeamWorkspace } from "../hooks/useTeamWorkspace";
import { WorkspaceShell } from "./WorkspaceShell";
import { WorkspaceLoadingProvider, WorkspaceLoadingIndicator } from "./WorkspaceLoading";
import { ConversationLoading } from "./ConversationLoading";
import { WorkspaceNavigation } from "./WorkspaceNavigation";
import { WorkspaceNotices } from "./WorkspaceNotices";
import { WorkspaceTabs } from "./WorkspaceTabs";
import { WorkspaceWorkbench } from "./WorkspaceWorkbench";
import { WorkspaceUtility } from "./WorkspaceUtility";
import { TeamChat } from "./TeamChat";
import { ProgramNavigation } from "../embedded/ProgramTasks";
import { TeamContacts } from "./TeamContacts";
import { TeamWorkbench } from "./TeamWorkbench";
import { WorkspaceSettings, type WorkspaceSettingsProps } from "./WorkspaceSettings";
import shell from "./WorkspaceShell.module.css";
import { PaperWritingContext, usePaperWriting } from "../hooks/usePaperWriting";
import { PaperNavigation } from "./PaperNavigation";
import { PaperMaterials } from "./PaperMaterials";
import { PaperWriting } from "./PaperWriting";
import { PaperSourcePane } from "./PaperSourcePane";
import type { PaperSource } from "./paperSource";
import { isResearchTool, RESEARCH_TOOLS } from "../research-tools/model";
import { usePaperResearch } from "../hooks/usePaperResearch";
import { ResearchPaperIntakeContext } from "./ResearchPaperIntake";
import type { SettingsTarget } from "../settingsNavigation";
import { WorkspaceQuickOpen, type QuickOpenFilter } from "./WorkspaceQuickOpen";

const TaskFocusPanel = lazy(() => import("../TaskFocusPanel").then((module) => ({ default: module.TaskFocusPanel })));
const TaskboardPage = lazy(() => import("../../../routes/taskboard/TaskboardPage").then((module) => ({ default: module.TaskboardPage })));
interface WorkspaceViewProps {
  navigationLoading?: boolean; navigationError?: string | null;
  tasks: TaskState[]; sessions: SessionSnapshot[]; summaries: TaskSummary[]; allSummaries: TaskSummary[];
  currentTaskId: string | null; currentSessionId: string | null;
  initialMessage: { taskId: string; text: string } | null; search: string;
  modelCatalog: ModelCatalog; modelSelection: ModelSelection | null;
  onSearch: (value: string) => void; onOpen: (task: TaskSummary) => void; onNew: () => void;
  onClear: () => void; onTaskUpdated: (task: TaskState) => void; onTaskCreated: (task: TaskState, text: string) => void;
  onRename: (id: string, title: string) => Promise<void>; onArchive: (id: string) => Promise<void>;
  onReopen: (id: string) => Promise<void>; archived: boolean; onArchivedChange: (value: boolean) => void;
  onSettings: () => void;
  settings: WorkspaceSettingsProps; notice: string | null; onReconnect: () => void;
}
function HomeDraftStage({ sessions, modelCatalog, modelSelection, onTaskUpdated, onOpenSettings, onTaskCreated }: {
  sessions: SessionSnapshot[]; modelCatalog: ModelCatalog; modelSelection: ModelSelection | null;
  onTaskUpdated: (task: TaskState) => void; onOpenSettings: (target?: SettingsTarget) => void;
  onTaskCreated: (task: TaskState, text: string) => void;
}) {
  return <div className={shell.sessionStage} role="tabpanel" aria-label="新对话">
    <Suspense fallback={<ConversationLoading />}>
      <TaskFocusPanel draft sessions={sessions} modelCatalog={modelCatalog} modelSelection={modelSelection}
        showInfo={false} onTaskUpdated={onTaskUpdated} onOpenSettings={onOpenSettings} onTaskCreated={onTaskCreated} />
    </Suspense>
  </div>;
}
export function WorkspaceView(props: WorkspaceViewProps) {
  const tabs = useWorkspaceTabs();
  const paper = usePaperWriting();
  const { message } = App.useApp();
  const [paperTaskId, setPaperTaskId] = useState<string | null>(null);
  const anchor = props.tasks.find((task) => task.id === (paperTaskId ?? props.currentTaskId));
  const intake = usePaperResearch(props.tasks, anchor, paper, tabs.active === "tool-writing");
  const sourceTrigger = useRef<{ source: PaperSource; element: HTMLElement } | null>(null);
  const researchId = tabs.active.replace(/^tool-/, "");
  const research = isResearchTool(researchId) ? RESEARCH_TOOLS.find((tool) => tool.id === researchId) : undefined;
  useEffect(() => { if (isResearchTool(researchId)) paper.open(researchId); }, [researchId]);
  const [teamOpen, setTeamOpen] = useState(false);
  const [settingsTarget, setSettingsTarget] = useState<SettingsTarget | undefined>();
  function openSettings(target?: SettingsTarget) { setSettingsTarget(target); props.onSettings(); }
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickFilter, setQuickFilter] = useState<QuickOpenFilter>("all");
  const [workflowRequested, setWorkflowRequested] = useState(false);
  const workflowOpened = useCallback(() => setWorkflowRequested(false), []);
  const team = useTeamWorkspace(teamOpen);
  const [researchDetailsContainer, setResearchDetailsContainer] = useState<HTMLDivElement | null>(null);
  const [infoContainer, setInfoContainer] = useState<HTMLDivElement | null>(null);
  useSelectedTab(props, tabs);
  function openDraft(draftMode?: "research") {
    setTeamOpen(false);
    tabs.open({ id: `draft-${crypto.randomUUID()}`, title: "新建会话", kind: "draft", draftMode });
    props.onNew();
  }
  function startNew() { openDraft(); }
  function openTask(task: TaskSummary) {
    setTeamOpen(false);
    tabs.open({ id: `${task.isLegacy ? "session" : "task"}-${task.isLegacy ? task.sessionId : task.id}`, title: task.title, kind: task.isLegacy ? "session" : "task", entityId: task.isLegacy ? task.sessionId : task.id });
    props.onOpen(task);
  }
  const { activate, close, reopen, resolveTitle } = workspaceTabActions(props, tabs);
  function openUtility(id: string, title: string) {
    setTeamOpen(false);
    if (id === "tool-writing" && !paperTaskId && props.currentTaskId) setPaperTaskId(props.currentTaskId);
    tabs.open({ id, title, kind: "utility" });
  }

  function openQuickOpen(filter: QuickOpenFilter = "all") {
    setQuickFilter(filter);
    setQuickOpen(true);
  }

  const openAgentTask = taskOpener(props, openTask, (text) => void message.error(text));
  async function collectResearchMaterial(id: string) {
    const result = await intake.addMaterial(id);
    if (result && !paperTaskId && props.currentTaskId) setPaperTaskId(props.currentTaskId);
    return result;
  }
  async function dropResearchOnTab(transfer: DataTransfer) {
    try {
      if (await intake.dropMaterial(transfer)) {
        if (!paperTaskId && props.currentTaskId) setPaperTaskId(props.currentTaskId);
        openUtility("tool-writing", "论文文稿");
        void message.success("已收纳到论文素材");
      } else void message.warning("无法收纳该素材，请核对论文所属项目");
    } catch (error) { void message.error(error instanceof Error ? error.message : "收纳科研素材失败"); }
  }
  function reviewPaperSource(source: PaperSource | null, trigger = document.activeElement) {
    sourceTrigger.current = source && trigger instanceof HTMLElement ? { source, element: trigger } : null;
    paper.setReading(source);
  }
  useWorkspaceShortcuts({
    settingsOpen: props.settings.open, quickOpen, openQuickOpen, reopen, startNew, closeActive: () => close(tabs.active),
  });
  const showTaskboard = tabs.active === "board";

  function renderSession(tab: WorkspaceTab) {
    const task = props.tasks.find((item) => item.id === tab.entityId);
    const session = props.sessions.find((item) => item.id === tab.entityId);
    if (tab.kind === "utility") {
      if (tab.id === "board") return showTaskboard && !teamOpen ? <TaskboardPage embedded onOpenTaskSession={openAgentTask} workflowRequested={workflowRequested}
        onWorkflowOpened={workflowOpened} onOpenAgentTask={openAgentTask} /> : null;
      if (isResearchTool(tab.id.replace(/^tool-/, ""))) return tabs.active === tab.id ? <PaperWriting onReviewSource={reviewPaperSource} /> : null;
      return <WorkspaceUtility id={tab.id} title={tab.title} />;
    }
    if (tab.kind !== "draft" && !task && !session) return props.navigationLoading ? <ConversationLoading /> : <div className={shell.notice} role="status">
      <span>该会话暂时无法读取</span><button type="button" onClick={props.onReconnect}>重试读取</button>
    </div>;
    return <TaskFocusPanel draft={tab.kind === "draft"} task={tab.kind === "task" ? task : undefined} legacySession={tab.kind === "session" ? session : undefined}
      sessions={props.sessions} modelCatalog={props.modelCatalog} modelSelection={props.modelSelection}
      researchDetailsContainer={researchDetailsContainer}
      infoContainer={tabs.active === tab.id && !teamOpen ? infoContainer : null} showInfo={tabs.active === tab.id && !teamOpen}
      initialMessage={props.initialMessage?.taskId === task?.id ? props.initialMessage?.text : undefined}
      onTaskUpdated={props.onTaskUpdated}
      onOpenSettings={openSettings} draftMode={tab.draftMode} onNewResearch={() => openDraft("research")}
      onTaskCreated={(created, text) => { tabs.replace(tab.id, { id: `task-${created.id}`, title: created.title, kind: "task", entityId: created.id }); props.onTaskCreated(created, text); }} />;
  }
  return <WorkspaceLoadingProvider><PaperWritingContext.Provider value={{ ...paper, setReading: reviewPaperSource, openWriting: () => openUtility("tool-writing", "论文文稿") }}><ResearchPaperIntakeContext.Provider value={collectResearchMaterial}>
    <ProgramNavigation tasks={props.tasks} loading={props.navigationLoading} current={props.currentTaskId} members={team.participants} onOpen={id => {
      const task = props.tasks.find(item => item.id === id && item.status !== "archived");
      if (task) openTask(taskToSummary(task));
    }}>
    <WorkspaceShell route={teamOpen ? "team" : tabs.active} team={teamOpen}
      tabs={<WorkspaceTabs tabs={tabs} onActivate={activate} onClose={close} onNew={startNew} onReopen={reopen} resolveTitle={resolveTitle} onPaperMaterialDrop={dropResearchOnTab} />}
      toolPanels={!teamOpen && research ? {
        leftTitle: research.left, rightTitle: research.right,
        left: <PaperNavigation indexCandidates={intake.references} onCollectReference={intake.collectReference}
          onBack={() => { tabs.setActive("home"); props.onClear(); }} onTool={(id) => openUtility(`tool-${id}`, RESEARCH_TOOLS.find((tool) => tool.id === id)!.label)} />,
        right: <PaperMaterials researchMaterials={intake.suggestions} onResearchDrop={intake.dropMaterial} onAddResearchMaterial={collectResearchMaterial} />,
        review: paper.reading ? { source: paper.reading, content: <PaperSourcePane key={`${paper.reading.kind}:${paper.reading.id}`}
          source={paper.reading} trigger={sourceTrigger.current?.source === paper.reading ? sourceTrigger.current.element : null}
          onClose={() => reviewPaperSource(null)} /> } : undefined,
      } : undefined}
      navigation={dismiss => <><div className={shell.dockStage} hidden={teamOpen}><WorkspaceNavigation loading={props.navigationLoading && !props.tasks.length && !props.sessions.length} error={props.navigationError} onRetry={props.onReconnect} tasks={props.summaries} activeId={props.currentTaskId ?? props.currentSessionId ?? undefined}
        notices={<WorkspaceNotices tasks={props.tasks} connection={props.settings.connectionState} onOpen={task => { dismiss(); openTask(task); }} />}
        search={props.search} onSearch={props.onSearch} onOpen={task => { dismiss(); openTask(task); }} onNew={() => { dismiss(); startNew(); }} onUtility={(id, title) => { dismiss(); openUtility(id, title); }} onQuickOpen={() => { dismiss(); openQuickOpen(); }} onTeam={() => setTeamOpen(true)} onSettings={() => { dismiss(); openSettings(); }} onRename={props.onRename} onArchive={props.onArchive} onReopen={props.onReopen} archived={props.archived} onArchivedChange={props.onArchivedChange} /></div>
        <div className={shell.dockStage} hidden={!teamOpen}><TeamContacts state={team} /></div></>}
      workbench={<><div className={shell.dockStage} hidden={teamOpen}>
        <div ref={setResearchDetailsContainer} className={shell.researchDetails} />
        <div className={shell.dockStage}><WorkspaceWorkbench tasks={props.allSummaries} activeId={props.currentTaskId}
        onOpen={openTask} onBrowse={openQuickOpen} onUtility={openUtility} infoRef={setInfoContainer} onPaperMaterialDrop={dropResearchOnTab} /></div></div>
        <div className={shell.dockStage} hidden={!teamOpen}><TeamWorkbench state={team} /></div></>}>
      {teamOpen ? <TeamChat state={team} onBack={() => setTeamOpen(false)} /> : <WorkspaceLoadingIndicator busy={props.settings.connectionState !== "connected"} error={props.notice} onRetry={props.onReconnect} />}
      <div className={shell.stage} hidden={teamOpen} style={teamOpen ? { display: "none" } : undefined}>
        {tabs.items.map((tab) => <div key={tab.id} className={shell.sessionStage} hidden={tab.id !== tabs.active} role="tabpanel" aria-label={resolveTitle(tab)}><Suspense fallback={<ConversationLoading />}>{renderSession(tab)}</Suspense></div>)}
        {tabs.active === "home" && <HomeDraftStage sessions={props.sessions} modelCatalog={props.modelCatalog} modelSelection={props.modelSelection} onTaskUpdated={props.onTaskUpdated} onOpenSettings={openSettings} onTaskCreated={(created, text) => { tabs.open({ id: `task-${created.id}`, title: created.title, kind: "task", entityId: created.id }); props.onTaskCreated(created, text); }} />}
      </div>
    </WorkspaceShell>
    </ProgramNavigation>
    <WorkspaceSettings {...props.settings} target={settingsTarget} onReconnect={props.onReconnect} />
    <WorkspaceQuickOpen open={quickOpen} filter={quickFilter} onFilter={setQuickFilter} tasks={props.allSummaries}
      onClose={() => setQuickOpen(false)} onOpenTask={openTask} commands={[
        { id: "new", label: "新建任务", keywords: "会话 new task", run: startNew },
        { id: "board", label: "任务看板", keywords: "项目 board", run: () => openUtility("board", "任务看板") },
        { id: "workflow", label: "议题工作流", keywords: "运行 审阅 workflow", run: () => { setWorkflowRequested(true); openUtility("board", "任务看板"); } },
        { id: "resources", label: "资源", keywords: "文件 files", run: () => openUtility("resources", "资源") },
        { id: "writing", label: "论文文稿", keywords: "写作 导出 paper", run: () => openUtility("tool-writing", "论文文稿") },
        { id: "settings", label: "设置", keywords: "模型 配置 settings", run: props.onSettings },
      ]} />
  </ResearchPaperIntakeContext.Provider></PaperWritingContext.Provider></WorkspaceLoadingProvider>;
}

interface WorkspaceShortcuts {
  settingsOpen: boolean;
  quickOpen: boolean;
  openQuickOpen: () => void;
  reopen: () => void;
  startNew: () => void;
  closeActive: () => void;
}

function useWorkspaceShortcuts(actions: WorkspaceShortcuts) {
  useEffect(() => {
    const shortcuts = (event: KeyboardEvent) => {
      if (actions.settingsOpen || actions.quickOpen || !isWorkspaceShortcut(event)) return;
      const key = event.key.toLowerCase();
      if (key === "k" && !event.shiftKey) {
        const modal = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]'));
        if (modal.some((dialog) => dialog.getClientRects().length > 0)) return;
        event.preventDefault();
        actions.openQuickOpen();
      }
      if (key === "t") { event.preventDefault(); if (event.shiftKey) actions.reopen(); else actions.startNew(); }
      if (key === "w") { event.preventDefault(); actions.closeActive(); }
    };
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  });
}

function isWorkspaceShortcut(event: KeyboardEvent) {
  return (event.metaKey || event.ctrlKey) && !event.altKey && !event.isComposing && !event.defaultPrevented;
}

function useSelectedTab(props: WorkspaceViewProps, tabs: ReturnType<typeof useWorkspaceTabs>) {
  useEffect(() => {
    if (props.currentTaskId) {
      const task = props.tasks.find((item) => item.id === props.currentTaskId);
      if (task) tabs.open({ id: `task-${task.id}`, title: task.title, kind: "task", entityId: task.id });
    } else if (props.currentSessionId) {
      const session = props.sessions.find((item) => item.id === props.currentSessionId);
      if (session) tabs.open({ id: `session-${session.id}`, title: sessionToLegacySummary(session).title, kind: "session", entityId: session.id });
    }
    // 仅响应选择和初始数据到达，状态更新不抢占正在浏览的工具标签。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.currentTaskId, props.currentSessionId, Boolean(props.tasks.length), Boolean(props.sessions.length)]);
}

function workspaceTabActions(props: WorkspaceViewProps, tabs: ReturnType<typeof useWorkspaceTabs>) {
  function activate(id: string) {
    tabs.setActive(id);
    const tab = tabs.items.find((item) => item.id === id);
    if (tab?.kind === "draft") { props.onNew(); return; }
    const task = props.tasks.find((item) => tab?.kind === "task" && item.id === tab.entityId);
    const session = props.sessions.find((item) => tab?.kind === "session" && item.id === tab.entityId);
    if (task) props.onOpen(taskToSummary(task));
    else if (session) props.onOpen(sessionToLegacySummary(session));
  }
  function close(id: string) { const next = tabs.close(id); if (next !== "home") activate(next); else props.onClear(); }
  function reopen() { const tab = tabs.reopen(); if (tab) { const task = props.summaries.find((item) => item.id === tab.entityId || item.sessionId === tab.entityId); if (task) props.onOpen(task); } }
  function resolveTitle(tab: WorkspaceTab): string {
    const task = props.tasks.find((item) => tab.kind === "task" && item.id === tab.entityId);
    const session = props.sessions.find((item) => tab.kind === "session" && item.id === tab.entityId);
    return tab.renamed ? tab.title : task?.title ?? (session ? sessionToLegacySummary(session).title : tab.title);
  }
  return { activate, close, reopen, resolveTitle };
}

function taskOpener(props: WorkspaceViewProps, openTask: (task: TaskSummary) => void, onError: (message: string) => void) {
  async function openAgentTask(id: string) {
    try {
      const task = props.tasks.find((item) => item.id === id) ?? await loadTask(id);
      props.onTaskUpdated(task);
      openTask(taskToSummary(task));
    } catch (error) {
      onError(error instanceof Error ? error.message : "无法打开代理会话");
    }
  }
  return openAgentTask;
}
