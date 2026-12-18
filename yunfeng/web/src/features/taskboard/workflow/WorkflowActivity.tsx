/* 按议题展示子代理运行状态，定位真实任务和执行结果。
 * Created on 2026-12-03
 * @author: https://github.com/Linmoqian
 */
import { Button, Input } from "antd";
import { ArrowUpRight, Check, Circle, Minus, Play, Search, X } from "lucide-react";
import { WorkflowMarkdown } from "./WorkflowMarkdown";
import { workflowStages, type WorkflowItem, type WorkflowRun } from "./runner";
import styles from "./WorkflowActivity.module.css";

const states = {
  running: { label: "运行中", icon: Play },
  failed: { label: "失败", icon: X },
  completed: { label: "已完成", icon: Check },
  pending: { label: "待执行", icon: Circle },
  cancelled: { label: "已取消", icon: Minus },
} as const;

type ActivityStatus = WorkflowItem["status"];
type Filter = "all" | ActivityStatus;

export interface WorkflowActivityView {
  search: string;
  filter: Filter;
  selectedId: string | null;
}
const statusOrder = Object.keys(states) as ActivityStatus[];
const agentStages = workflowStages.filter((stage) => stage.kind === "agent");

type ActivityCell = { id: string; role: string; item: WorkflowItem };
type ActivityRow = { id: string; label: string; cells: Map<string, ActivityCell> };
interface ActivityNavigation {
  onOpenIssue?: (issueId: string) => void;
  onOpenAgentTask?: (taskId: string) => void;
}

function collectRows(run: WorkflowRun | null) {
  const rows = new Map<string, ActivityRow>();
  const counts: Record<ActivityStatus, number> = { running: 0, failed: 0, completed: 0, pending: 0, cancelled: 0 };
  for (const { id, role } of agentStages) {
    const items = run?.stages.find((stage) => stage.id === id)?.items ?? [];
    for (const item of items) {
      const row = rows.get(item.id) ?? { id: item.id, label: item.label, cells: new Map<string, ActivityCell>() };
      row.cells.set(id, { id: `${id}:${item.id}`, role, item });
      rows.set(item.id, row);
      counts[item.status]++;
    }
  }
  return { rows: [...rows.values()], counts };
}

function CellLinks({ item, onOpenIssue, onOpenAgentTask }: ActivityNavigation & { item: ActivityCell["item"] }) {
  const { taskId } = item;
  if (!onOpenIssue && !(onOpenAgentTask && taskId)) return null;
  return (
    <div className={styles.links}>
      {taskId && onOpenAgentTask && <Button size="small" type="primary" icon={<ArrowUpRight size={14} />}
        onClick={() => onOpenAgentTask(taskId)}>打开代理会话</Button>}
      {onOpenIssue && <Button size="small" onClick={() => onOpenIssue(item.id)}>打开原议题</Button>}
    </div>
  );
}

function CellDetails({ cell, onOpenIssue, onOpenAgentTask }: ActivityNavigation & { cell: ActivityCell }) {
  const { item, role } = cell;
  const { icon: Icon, label } = states[item.status];
  return <section className={styles.details} aria-label="子代理任务详情">
    <header className={styles.detailsHeader}>
      <span className={styles.detailStatus} data-status={item.status}><Icon size={14} aria-hidden="true" />{label}</span>
      <span>{role}</span>
    </header>
    <h3>{item.label}</h3>
    {(item.model || item.tokens !== undefined) && <dl className={styles.metadata}>
      {item.model && <><dt>模型</dt><dd>{item.model}</dd></>}
      {item.tokens !== undefined && <><dt>Token</dt><dd>{item.tokens.toLocaleString("zh-CN")}</dd></>}
    </dl>}
    <CellLinks item={item} onOpenIssue={onOpenIssue} onOpenAgentTask={onOpenAgentTask} />
    {item.status === "completed" && item.detail ? <WorkflowMarkdown content={item.detail} />
      : item.detail && <p className={styles.feedback}>{item.detail}</p>}
  </section>;
}

export function WorkflowActivity({
  run, onOpenIssue, onOpenAgentTask, focusCellId, view, onChange,
}: ActivityNavigation & {
  run: WorkflowRun | null;
  focusCellId?: string;
  view: WorkflowActivityView;
  onChange: (patch: Partial<WorkflowActivityView>) => void;
}) {
  const { search, filter, selectedId } = view;
  const { rows, counts } = collectRows(run);
  const total = rows.reduce((sum, row) => sum + row.cells.size, 0);
  const query = search.trim().toLocaleLowerCase();
  const filteredRows = rows.flatMap((row) => {
    const matchesIssue = row.label.toLocaleLowerCase().includes(query);
    const cells = new Map([...row.cells].filter(([, { item, role }]) =>
      (filter === "all" || filter === item.status)
      && (matchesIssue || role.includes(query) || item.taskId?.toLocaleLowerCase().includes(query)),
    ));
    return cells.size ? [{ ...row, cells }] : [];
  });
  const visibleCells = filteredRows.flatMap((row) => [...row.cells.values()]);
  const selected = visibleCells.find((cell) => cell.id === selectedId)
    ?? statusOrder.flatMap((status) => visibleCells.filter((cell) => cell.item.status === status))[0];

  if (!rows.length) return <p className={styles.empty}>运行工作流后，可在这里跟踪每条议题的规划和审阅。</p>;

  return <div className={styles.activity}>
    <div className={styles.controls}>
      <Input size="small" type="search" prefix={<Search size={15} aria-hidden="true" />}
        aria-label="搜索工作流议题或任务" placeholder="搜索议题或任务" value={search}
        onChange={(event) => onChange({ search: event.target.value })} allowClear />
      <div className={styles.filters} role="group" aria-label="按子代理状态筛选">
        <button type="button" aria-pressed={filter === "all"} onClick={() => onChange({ filter: "all" })}>全部 <span>{total}</span></button>
        {statusOrder.filter((status) => counts[status] > 0 || filter === status).map((status) => {
          const { icon: Icon, label } = states[status];
          return <button key={status} type="button" data-status={status} aria-pressed={filter === status}
            onClick={() => onChange({ filter: filter === status ? "all" : status })}>
            <Icon size={13} aria-hidden="true" />{label} <span>{counts[status]}</span>
          </button>;
        })}
      </div>
    </div>
    {filteredRows.length ? <div className={styles.layout}>
      <table aria-label="子代理状态矩阵" className={styles.matrix}>
        <thead><tr><th scope="col">议题</th>{agentStages.map(({ id, role }) => <th key={id} scope="col">{role}</th>)}</tr></thead>
        <tbody>{filteredRows.map(({ id, label, cells }) => <tr key={id}>
          <th scope="row">{label}</th>
          {agentStages.map(({ id: stageId, role }) => {
            const cell = cells.get(stageId);
            if (!cell) return <td key={stageId}><span className={styles.unavailable} aria-label="无匹配任务">—</span></td>;
            const { icon: Icon, label: statusLabel } = states[cell.item.status];
            const cellLabel = `${role}，${label}，${statusLabel}`;
            return <td key={stageId}>
              <button type="button" className={styles.cell} data-status={cell.item.status}
                aria-label={cellLabel} title={cellLabel} aria-pressed={selected?.id === cell.id}
                autoFocus={focusCellId === cell.id}
                onClick={() => onChange({ selectedId: cell.id })}><Icon size={16} aria-hidden="true" /></button>
            </td>;
          })}
        </tr>)}</tbody>
      </table>
      {selected && <CellDetails cell={selected} onOpenIssue={onOpenIssue} onOpenAgentTask={onOpenAgentTask} />}
    </div> : <div className={styles.empty} role="status">
      没有符合当前筛选的子代理任务。
      <Button type="link" size="small" onClick={() => onChange({ search: "", filter: "all" })}>清除筛选</Button>
    </div>}
  </div>;
}
