/* 工作区命令与会话快速打开，复用当前任务快照和页签操作。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { Input, Modal, Segmented, type InputRef } from "antd";
import { ArrowUpRight, Clock3, Command, Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { needsTaskAttention, type TaskSummary } from "../taskPresentation";
import styles from "./WorkspaceQuickOpen.module.css";

export type QuickOpenFilter = "all" | "attention" | "running";

export interface WorkspaceCommand {
  id: string;
  label: string;
  keywords?: string;
  run: () => void;
}

interface WorkspaceQuickOpenProps {
  open: boolean;
  filter: QuickOpenFilter;
  onFilter: (filter: QuickOpenFilter) => void;
  tasks: TaskSummary[];
  commands: WorkspaceCommand[];
  onOpenTask: (task: TaskSummary) => void;
  onClose: () => void;
}

function priority(task: TaskSummary) {
  if (task.section === "waiting_approval") return 0;
  if (task.section === "attention") return 1;
  return task.section === "running" ? 2 : 3;
}

type Result = { key: string; item: WorkspaceCommand; task?: never } | { key: string; task: TaskSummary; item?: never };

const filters: Array<{ label: string; value: QuickOpenFilter }> = [
  { label: "全部", value: "all" },
  { label: "待处理", value: "attention" },
  { label: "运行中", value: "running" },
];

export function WorkspaceQuickOpen({ open, filter, onFilter, tasks, commands, onOpenTask, onClose }: WorkspaceQuickOpenProps) {
  const id = useId();
  const input = useRef<InputRef>(null);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState(0);
  const found = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
    const matches = (fields: Array<string | undefined>) => {
      const haystack = fields.filter(Boolean).join(" ").toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    };
    return {
      commands: filter === "all" ? commands.filter((item) => matches([item.label, item.keywords])) : [],
      tasks: tasks.filter((task) => {
        if (filter === "attention" && !needsTaskAttention(task)) return false;
        if (filter === "running" && task.section !== "running") return false;
        if (task.section === "archived" && tokens.length === 0) return false;
        return matches([task.title, task.projectName, task.statusLabel, task.cwd, task.currentAction]);
      }).sort((left, right) => priority(left) - priority(right) || Date.parse(right.updatedAt) - Date.parse(left.updatedAt)),
    };
  }, [query, filter, tasks, commands]);
  const results: Result[] = [
    ...found.commands.map((item) => ({ key: `command-${item.id}`, item })),
    ...found.tasks.slice(0, 40).map((task) => ({ key: `task-${task.id}`, task })),
  ];
  const active = Math.min(selection, results.length - 1);

  useEffect(() => {
    if (!open || active < 0) return;
    document.getElementById(`${id}-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, id, open]);

  function run(result: Result) {
    onClose();
    if (result.task) onOpenTask(result.task);
    else result.item.run();
  }

  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      run(results[active]);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && results.length) {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setSelection((active + direction + results.length) % results.length);
    }
  }

  return <Modal centered title="快速打开" open={open} footer={null} width={580} onCancel={onClose}
    afterOpenChange={(visible) => {
      if (visible) input.current?.focus();
      else { setQuery(""); setSelection(0); }
    }}>
    <div className={styles.content}>
      <Input ref={input} size="large" prefix={<Search size={17} aria-hidden="true" />} placeholder="搜索会话、项目或操作…"
        role="combobox" aria-label="搜索会话、项目或操作" aria-controls={id} aria-autocomplete="list" aria-expanded={open}
        aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined} value={query}
        onChange={(event) => { setQuery(event.target.value); setSelection(0); }} onKeyDown={navigate} />
      <Segmented<QuickOpenFilter> aria-label="会话状态" size="small" options={filters} value={filter}
        onChange={(value) => { onFilter(value); setSelection(0); input.current?.focus(); }} />
      <div className={styles.results} id={id} role="listbox" aria-label="快速打开结果">
        {results.map((result, index) => {
          const { item, task } = result;
          return <div key={result.key} id={`${id}-${index}`} role="option" aria-selected={index === active}
            className={styles.result} data-tone={task?.section} onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => { if (active !== index) setSelection(index); }} onClick={() => run(result)}>
            {item ? <Command size={15} aria-hidden="true" /> : <Clock3 size={15} aria-hidden="true" />}
            <span className={styles.itemText}><strong>{item?.label ?? task?.title}</strong>
              {task && <small>{task.projectName}</small>}
            </span>
            {task && <span className={styles.itemStatus}>{task.statusLabel}</span>}
            <ArrowUpRight className={styles.arrow} size={14} aria-hidden="true" />
          </div>;
        })}
      </div>
      {!results.length && <p className={styles.empty} role="status">{query.trim() ? "没有匹配的会话或操作" : filter === "attention" ? "没有待审批或失败的任务" : "没有正在运行的任务"}</p>}
      {found.tasks.length > 40 && <p className={styles.count} role="status">显示前 40 条会话，共 {found.tasks.length} 条。可继续输入以缩小范围。</p>}
      <div className={styles.hints} aria-hidden="true"><span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 打开</span><span><kbd>Esc</kbd> 关闭</span></div>
    </div>
  </Modal>;
}
