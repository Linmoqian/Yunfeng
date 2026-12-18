/* 用同一份执行快照展示横向轨迹及阶段详情。
 * Created on 2026-12-03
 * @author: https://github.com/Linmoqian
 */
import { Button } from "antd";
import { ArrowUpRight, Bot, ChevronDown, Terminal } from "lucide-react";
import { useId, useState } from "react";
import { workflowStages, type WorkflowRun } from "./runner";
import styles from "./WorkflowRunPanel.module.css";

type Stage = WorkflowRun["stages"][number];
type StageItem = Stage["items"][number];

const statusText: Record<Stage["status"], string> = {
  pending: "待执行",
  running: "执行中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

function StageItemRow({ item, inspect }: { item: StageItem; inspect?: () => void }) {
  const Icon = inspect ? Bot : Terminal;
  return <li className={styles.item}>
    <div className={styles.itemTitle}>
      <Icon size={14} aria-hidden="true" />
      <strong>{item.label}</strong>
      <span className={styles.itemStatus} data-status={item.status}>{statusText[item.status]}</span>
      {inspect && <Button type="text" size="small" icon={<ArrowUpRight size={14} />}
        onClick={inspect} aria-label={`查看代理任务 ${item.label}`}>查看</Button>}
    </div>
    {!inspect && item.detail && <p>{item.detail}</p>}
  </li>;
}

export function WorkflowStages({ run, onInspectAgent }: {
  run: WorkflowRun | null; onInspectAgent: (stageId: string, issueId: string) => void;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const stages = workflowStages.map((definition) => ({
    ...definition,
    role: definition.kind === "agent" ? definition.role : "脚本",
    stage: run?.stages.find((stage) => stage.id === definition.id),
  }));

  function reveal(stageId: string) {
    setExpanded((previous) => ({ ...previous, [stageId]: true }));
    const heading = document.getElementById(`${id}-${stageId}-heading`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: "nearest" });
  }

  return <>
    <div className={styles.trackScroll}>
      <ol aria-label="工作流阶段轨迹" className={styles.track}>
        {stages.map(({ id: stageId, title, kind, role, stage }) => {
          const status = stage?.status ?? "pending";
          const Icon = kind === "agent" ? Bot : Terminal;
          return <li className={styles.trackStep} key={stageId} data-status={status}>
            <button type="button" className={styles.trackButton} aria-current={status === "running" ? "step" : undefined}
              aria-label={`${title}，${statusText[status]}`} onClick={() => reveal(stageId)}>
              <span className={styles.dot} aria-hidden="true" />
              <strong>{title}</strong>
              <span className={styles.trackRole}><Icon size={13} aria-hidden="true" />{role}</span>
            </button>
          </li>;
        })}
      </ol>
    </div>
    <ol aria-label="工作流阶段详情" className={styles.timeline}>
      {stages.map(({ id: stageId, title, kind, stage }) => {
        const status = stage?.status ?? "pending";
        const items = stage?.items ?? [];
        const settled = items.filter((item) => item.status !== "pending" && item.status !== "running").length;
        const open = expanded[stageId] ?? (status === "running" || status === "failed");
        const contentId = `${id}-${stageId}-items`;
        const headingId = `${id}-${stageId}-heading`;
        return <li key={stageId} className={styles.stage} data-status={status}>
          <span className={styles.dot} aria-hidden="true" />
          {items.length > 0 ? <button className={styles.stageButton} id={headingId} type="button" aria-expanded={open} aria-controls={contentId}
            onClick={() => setExpanded((previous) => ({ ...previous, [stageId]: !open }))}>
            <strong>{title}</strong>
            <span className={styles.stageStatus}>{statusText[status]}</span>
            <span className={styles.muted} title="已处理项 / 总项">{settled}/{items.length}</span>
            <ChevronDown className={styles.chevron} size={15} aria-hidden="true" />
          </button> : <div className={styles.stageButton} id={headingId} tabIndex={-1}>
            <strong>{title}</strong><span className={styles.stageStatus}>{statusText[status]}</span>
          </div>}
          {items.length > 0 && <ul id={contentId} className={styles.items} hidden={!open}>
            {items.map((item) => <StageItemRow key={item.id} item={item}
              inspect={kind === "agent" ? () => onInspectAgent(stageId, item.id) : undefined} />)}
          </ul>}
        </li>;
      })}
    </ol>
  </>;
}
