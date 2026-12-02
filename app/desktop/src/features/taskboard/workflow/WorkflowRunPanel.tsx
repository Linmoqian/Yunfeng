/* 任务看板工作流运行面板，流程轨迹和产物来自执行器。
 * Created on 2026-12-02
 * @author: https://github.com/Linmoqian
 */
import { Alert, Button, Modal } from "antd";
import { Download, FileText, Kanban, Settings2, Square, Workflow } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import type { Task } from "../types";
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
}

const statusText: Record<WorkflowRun["status"], string> = {
  running: "运行中",
  stopping: "正在停止",
  completed: "已完成",
  failed: "执行失败",
  cancelled: "已停止",
};

type Artifact = WorkflowRun["artifacts"][number];

function subscribe(listener: () => void) {
  return workflowRuns.subscribe(listener);
}

function downloadArtifact({ filename, content }: Artifact) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function WorkflowArtifacts({ artifacts, onOpenBoard }: { artifacts: Artifact[]; onOpenBoard: () => void }) {
  const [preview, setPreview] = useState<Artifact | null>(null);

  return <footer className={styles.footer}>
    <section aria-label="工作流产物" className={styles.artifacts}>
      <h3>产物 {artifacts.length > 0 && <span>{artifacts.length}</span>}</h3>
      {artifacts.length === 0 && <p className={styles.muted}>暂无产物</p>}
      {artifacts.map((artifact) => <div className={styles.artifact} key={artifact.id}>
        <Button type="text" size="small" icon={<FileText size={15} />} onClick={() => setPreview(artifact)}>
          {artifact.title}
        </Button>
        <Button type="text" size="small" aria-label={`下载${artifact.title}`} title="下载 Markdown"
          icon={<Download size={15} />} onClick={() => downloadArtifact(artifact)} />
      </div>)}
    </section>
    <Button size="small" icon={<Kanban size={15} />} onClick={onOpenBoard}>议题看板</Button>
    <Modal title={preview?.title} open={Boolean(preview)} onCancel={() => setPreview(null)}
      width={720} destroyOnHidden
      footer={preview && <Button icon={<Download size={15} />} onClick={() => downloadArtifact(preview)}>下载 Markdown</Button>}>
      <pre className={styles.preview}>{preview?.content}</pre>
    </Modal>
  </footer>;
}

export function WorkflowRunPanel({ projectId, projectName, workspacePath, issues, onOpenBoard }: WorkflowRunPanelProps) {
  const [configOpen, setConfigOpen] = useState(false);
  const [stopError, setStopError] = useState("");
  const run = useSyncExternalStore(subscribe, () => workflowRuns.get(projectId));
  const busy = run?.status === "running" || run?.status === "stopping";
  const completedStages = run?.stages.filter((stage) => stage.status === "completed").length ?? 0;
  const agentItems = run?.stages.filter((stage) => workflowStages.some((definition) =>
    definition.id === stage.id && definition.kind === "agent",
  )).flatMap((stage) => stage.items) ?? [];
  const activeAgents = agentItems.filter((item) => item.status === "running").length;
  const hasTokens = agentItems.some((item) => item.tokens !== undefined);
  const tokens = hasTokens ? agentItems.reduce((total, item) => total + (item.tokens ?? 0), 0) : undefined;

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
          <div className={styles.title}><Workflow size={18} aria-hidden="true" /><h2>议题工作流</h2></div>
          <div className={styles.actions}>
            <Button size="small" type={run ? "default" : "primary"} icon={<Settings2 size={15} />}
              disabled={!workspacePath || busy} onClick={() => { setStopError(""); setConfigOpen(true); }}>
              {run ? "配置" : "配置并运行"}
            </Button>
            {busy && <Button size="small" danger icon={<Square size={13} />}
              loading={run?.status === "stopping"} onClick={stop}>停止运行</Button>}
          </div>
        </div>
        {run && <div className={styles.summary} aria-live="polite">
          <span className={styles.runStatus} data-status={run.status}><i aria-hidden="true" />{statusText[run.status]}</span>
          <span>阶段 {completedStages}/{run.stages.length}</span>
          <span>{activeAgents} 个代理工作中</span>
          <span>并发上限 {run.concurrency}</span>
          {run.model && <span>{run.model}</span>}
          {tokens !== undefined && <span>{tokens.toLocaleString("zh-CN")} tokens</span>}
          <span>{run.issueCount} 个议题</span>
        </div>}
        {!workspacePath && <p className={styles.muted}>请在任务看板中选择一个本地项目。</p>}
        {(stopError || run?.error) && <Alert className={styles.alert} type="error" showIcon message={stopError || run?.error} />}
      </header>

      <WorkflowStages key={`stages-${run?.id ?? "ready"}`} run={run} />
      <WorkflowArtifacts key={`artifacts-${run?.id ?? "ready"}`} artifacts={run?.artifacts ?? []} onOpenBoard={onOpenBoard} />
    </div>
    {configOpen && workspacePath && <WorkflowRunConfig key={projectId} projectId={projectId} projectName={projectName}
      workspacePath={workspacePath} issues={issues} onClose={() => setConfigOpen(false)} />}
  </section>;
}
