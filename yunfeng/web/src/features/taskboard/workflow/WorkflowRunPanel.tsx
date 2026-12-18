/* 管理议题工作流的运行控制，并连接阶段、子代理和产物视图。
 * Created on 2026-12-03
 * @author: https://github.com/Linmoqian
 */
import { Alert, Button, Tabs } from "antd";
import { ArrowLeft, FileText, Grid2X2, Settings2, Square, Workflow } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import type { Task } from "../types";
import { WorkflowActivity, type WorkflowActivityView } from "./WorkflowActivity";
import { WorkflowArtifacts } from "./WorkflowArtifacts";
import { WorkflowRunConfig } from "./WorkflowRunConfig";
import { WorkflowStages } from "./WorkflowStages";
import { workflowRuns, workflowStages, type WorkflowRun } from "./runner";
import styles from "./WorkflowRunPanel.module.css";

interface WorkflowRunPanelProps {
  projectId: string;
  projectName: string;
  workspacePath?: string | null;
  issues: Task[];
  onOpenBoard: () => void;
  onOpenIssue?: (issueId: string) => void;
  onOpenAgentTask?: (taskId: string) => void;
}

const statusText: Record<WorkflowRun["status"], string> = {
  running: "运行中",
  stopping: "正在停止",
  completed: "已完成",
  failed: "执行失败",
  cancelled: "已停止",
};

function RunSummary({ run }: { run: WorkflowRun }) {
  const settled = run.stages.filter(({ status }) => status !== "pending" && status !== "running").length;
  const usage = run.stages.flatMap((stage) => stage.items.map((item) => item.tokens))
    .filter((tokens) => tokens !== undefined);
  const tokens = usage.length ? usage.reduce((total, count) => total + count, 0) : undefined;

  return <div className={styles.summary}>
    <span className={styles.runStatus} data-status={run.status} role="status"><i aria-hidden="true" />{statusText[run.status]}</span>
    <span className={styles.stageProgress}>
      <progress value={settled} max={run.stages.length} aria-label="已结束阶段" />
      阶段 {settled}/{run.stages.length}
    </span>
    <span>{run.issueCount} 个议题 · 并发上限 {run.concurrency}</span>
    {run.model && <span>{run.model}</span>}
    {tokens !== undefined && <span>{tokens.toLocaleString("zh-CN")} tokens</span>}
  </div>;
}

type NavigationProps = Pick<WorkflowRunPanelProps, "onOpenIssue" | "onOpenAgentTask">;

interface ViewSnapshot extends WorkflowActivityView {
  tab: string;
}

const maxViewSnapshots = 24;
const defaultSnapshot: ViewSnapshot = { tab: "stages", search: "", filter: "all", selectedId: null };
const viewSnapshots = new Map<string, { runId: string | null; snapshot: ViewSnapshot }>();

function readView(projectId: string, runId: string | null) {
  const entry = viewSnapshots.get(projectId);
  return entry?.runId === runId ? entry.snapshot : defaultSnapshot;
}

function rememberView(projectId: string, runId: string | null, snapshot: ViewSnapshot) {
  viewSnapshots.delete(projectId);
  viewSnapshots.set(projectId, { runId, snapshot });
  if (viewSnapshots.size > maxViewSnapshots) {
    const oldest = viewSnapshots.keys().next().value;
    if (oldest !== undefined) viewSnapshots.delete(oldest);
  }
}

function WorkflowViews({ projectId, run, onOpenIssue, onOpenAgentTask }: NavigationProps & {
  projectId: string; run: WorkflowRun | null;
}) {
  const runId = run?.id ?? null;
  const [snapshot, setSnapshot] = useState(() => readView(projectId, runId));
  const [request, setRequest] = useState({ number: 0, cellId: "" });

  function updateView(patch: Partial<ViewSnapshot>) {
    const next = { ...readView(projectId, runId), ...patch };
    rememberView(projectId, runId, next);
    setSnapshot(next);
  }
  const activeAgents = workflowStages.filter((stage) => stage.kind === "agent")
    .reduce((total, { id }) => total + (run?.stages.find((stage) => stage.id === id)
      ?.items.filter((item) => item.status === "running").length ?? 0), 0);
  const artifactCount = run?.artifacts.length ?? 0;
  const waitingForArtifacts = !run || run.status === "running" || run.status === "stopping";

  function inspectAgent(stageId: string, issueId: string) {
    setRequest((previous) => ({ number: previous.number + 1, cellId: `${stageId}:${issueId}` }));
    updateView({ tab: "agents", search: "", filter: "all", selectedId: `${stageId}:${issueId}` });
  }

  return <Tabs className={styles.views} activeKey={snapshot.tab} onChange={(tab) => updateView({ tab })} items={[
    { key: "stages", label: <span className={styles.tab}><Workflow size={15} aria-hidden="true" />阶段</span>,
      children: <WorkflowStages run={run} onInspectAgent={inspectAgent} /> },
    { key: "agents", label: <span className={styles.tab}><Grid2X2 size={15} aria-hidden="true" />子代理
      {activeAgents > 0 && <span className={styles.tabCount} aria-label={`${activeAgents} 个正在运行`}>{activeAgents}</span>}</span>,
      children: <WorkflowActivity key={request.number} focusCellId={request.cellId} run={run}
        view={snapshot} onChange={updateView}
        onOpenIssue={onOpenIssue} onOpenAgentTask={onOpenAgentTask} /> },
    { key: "artifacts", label: <span className={styles.tab}><FileText size={15} aria-hidden="true" />产物
      {artifactCount > 0 && <span className={styles.tabCount}>{artifactCount}</span>}</span>,
      children: <WorkflowArtifacts artifacts={run?.artifacts ?? []} waiting={waitingForArtifacts} /> },
  ]} />;
}

export function WorkflowRunPanel({
  projectId, projectName, workspacePath, issues, onOpenBoard, onOpenIssue, onOpenAgentTask,
}: WorkflowRunPanelProps) {
  const [configOpen, setConfigOpen] = useState(false);
  const [stopError, setStopError] = useState("");
  const run = useSyncExternalStore(workflowRuns.subscribe, () => workflowRuns.get(projectId));
  const busy = run?.status === "running" || run?.status === "stopping";

  function stop() {
    setStopError("");
    try {
      workflowRuns.stop(projectId);
    } catch (error) {
      setStopError(error instanceof Error ? error.message : "停止运行失败");
    }
  }

  return <section className={styles.shell} aria-label="议题工作流">
    <div className={styles.panel}>
      <header className={styles.header}>
        <div className={styles.titleRow}>
          <div className={styles.title}>
            <Button size="small" type="text" icon={<ArrowLeft size={16} />} aria-label="返回议题看板"
              title="返回议题看板" onClick={onOpenBoard} />
            <h2>议题工作流</h2>
          </div>
          <div className={styles.actions}>
            {!busy && <Button size="small" type="primary" icon={<Settings2 size={15} />}
              disabled={!workspacePath} onClick={() => { setStopError(""); setConfigOpen(true); }}>
              {run ? "新运行" : "配置并运行"}
            </Button>}
            {busy && <Button size="small" danger icon={<Square size={13} />}
              loading={run?.status === "stopping"} onClick={stop}>停止运行</Button>}
          </div>
        </div>
        {run && <RunSummary run={run} />}
        {!workspacePath && <p className={styles.muted}>选择一个本地项目后可以运行工作流。</p>}
        {(stopError || run?.error) && <Alert className={styles.alert} type="error" showIcon message={stopError || run?.error} />}
      </header>
      <WorkflowViews key={run?.id ?? "ready"} projectId={projectId} run={run} onOpenIssue={onOpenIssue} onOpenAgentTask={onOpenAgentTask} />
    </div>
    {configOpen && workspacePath && <WorkflowRunConfig key={projectId} projectId={projectId} projectName={projectName}
      workspacePath={workspacePath} issues={issues} onClose={() => setConfigOpen(false)} />}
  </section>;
}
