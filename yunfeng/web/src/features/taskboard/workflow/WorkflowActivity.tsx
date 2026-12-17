/* 工作流子代理活动胶囊与实时状态矩阵。
 * Created on 2026-12-02
 * @author: https://github.com/Linmoqian
 */
import { Popover } from "antd";
import { Check, ChevronDown, Circle, Minus, Play, X } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { workflowStages, type WorkflowItem, type WorkflowRun } from "./runner";
import styles from "./WorkflowActivity.module.css";

const states = {
  running: { label: "运行中", icon: Play },
  completed: { label: "已完成", icon: Check },
  pending: { label: "待执行", icon: Circle },
  failed: { label: "失败", icon: X },
  cancelled: { label: "已取消", icon: Minus },
} as const;

type ActivityCell = {
  id: string;
  stage: string;
  role: string;
  item: WorkflowItem;
};

function CellDetails({ cell }: { cell: ActivityCell }) {
  const { item, stage, role } = cell;
  const detail = item.status === "failed" || item.status === "cancelled" ? item.detail?.trim() : undefined;

  return <div className={styles.details} aria-live="polite">
    <strong>{item.label}</strong>
    <dl>
      <dt>阶段</dt><dd>{stage} · {role}</dd>
      <dt>状态</dt><dd>{states[item.status].label}</dd>
      {item.model && <><dt>模型</dt><dd>{item.model}</dd></>}
      {item.tokens !== undefined && <><dt>Token</dt><dd>{item.tokens.toLocaleString("zh-CN")}</dd></>}
    </dl>
    {detail && <p>{detail}</p>}
  </div>;
}

export function WorkflowActivity({ run }: { run: WorkflowRun }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [selectedId, select] = useState<string | null>(null);
  const cells: ActivityCell[] = workflowStages.flatMap((definition) => {
    if (definition.kind !== "agent") return [];
    const stage = run.stages.find((entry) => entry.id === definition.id);
    return (stage?.items ?? []).map((item) => ({
      id: `${definition.id}:${item.id}`,
      stage: definition.title,
      role: definition.role,
      item,
    }));
  });
  const counts: Record<WorkflowItem["status"], number> = { running: 0, completed: 0, pending: 0, failed: 0, cancelled: 0 };
  cells.forEach(({ item }) => { counts[item.status]++; });
  const selected = cells.find((cell) => cell.id === selectedId);

  function escape(event: KeyboardEvent) {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
  }

  return <Popover trigger="click" open={open} onOpenChange={setOpen} placement="bottomLeft" destroyOnHidden
    content={<div id={id} role="dialog" aria-label="子代理活动" className={styles.content} onKeyDown={escape}>
      <div className={styles.heading}><strong>子代理活动</strong><span>{cells.length} 个子任务</span></div>
      <ul className={styles.summary} aria-label="子代理状态统计">
        {(Object.keys(states) as Array<keyof typeof states>).map((status) => {
          const { icon: Icon, label } = states[status];
          return <li key={status} data-status={status}><Icon size={12} aria-hidden="true" />{label} {counts[status]}</li>;
        })}
      </ul>
      {cells.length > 0 ? <ul className={styles.matrix} aria-label="子代理状态矩阵">
        {cells.map(({ id: cellId, item, role }, index) => {
          const { icon: Icon, label } = states[item.status];
          const cellLabel = `${role}，${item.label}，${label}`;
          return <li key={cellId}>
            <button type="button" className={styles.cell} data-status={item.status} title={cellLabel}
              aria-label={cellLabel} aria-pressed={cellId === selectedId} autoFocus={index === 0}
              onClick={() => select(cellId)}>
              <Icon size={15} aria-hidden="true" />
            </button>
          </li>;
        })}
      </ul> : <p className={styles.empty}>暂无子任务</p>}
      {selected && <CellDetails cell={selected} />}
    </div>}>
    <button ref={trigger} type="button" className={styles.trigger} data-active={counts.running > 0}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onKeyDown={escape}>
      <span className={styles.indicator} aria-hidden="true" />
      <span>活跃中 <strong>{counts.running}</strong></span>
      <ChevronDown size={13} aria-hidden="true" />
    </button>
  </Popover>;
}
