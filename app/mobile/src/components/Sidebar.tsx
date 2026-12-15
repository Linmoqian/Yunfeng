/* 手机首页与平板项目栏，共用设备入口、搜索和看板切换
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import { Monitor, Folder, SquareTerminal, Settings, Search, X, ListTodo, KanbanSquare, Plus } from "lucide-react";
import type { UseTasksResult } from "@/hooks/useTasks";
import { MapleMark } from "./MapleMark";
import { TaskList, type TaskActions } from "./TaskList";
import { TaskBoard } from "./TaskBoard";
import { WindowControls } from "./WindowControls";

export type Tool = "files" | "terminal";
export type Panel = "computers" | Tool | "settings";
interface Props extends TaskActions {
  tasks: UseTasksResult;
  activeId?: string;
  computer: string;
  board: boolean;
  onBoard: (open: boolean) => void;
  query: string;
  onQuery: (value: string) => void;
  onPanel: (panel: Panel) => void;
}

function HomeHeader({ computer, query, onQuery, onPanel }: Props) {
  const [searching, show] = useState(false);
  return <>
    <div className="home-header" data-tauri-drag-region>
      <WindowControls />
      {searching ? <>
        <Search size={18} />
        <input autoFocus aria-label="搜索任务" placeholder="搜索任务、项目或当前动作" value={query}
          onChange={e => onQuery(e.target.value)}
          onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); onQuery(""); show(false); } }} />
        <button className="icon-button" title="关闭搜索" onClick={() => { onQuery(""); show(false); }}><X size={19} /></button>
      </> : <>
        <button className="icon-button" title="设置" onClick={() => onPanel("settings")}><Settings size={20} /></button>
        <strong><MapleMark size={24} />云枫</strong>
        <button className="icon-button" title="搜索" onClick={() => show(true)}><Search size={20} /></button>
      </>}
    </div>
    <div className="workspace-tools">
      <button onClick={() => onPanel("computers")} title="选择电脑">
        <Monitor size={22} />{computer}</button>
      <button onClick={() => onPanel("terminal")}><SquareTerminal size={22} />终端</button>
      <button onClick={() => onPanel("files")}><Folder size={22} />文件</button>
    </div>
  </>;
}

export function Sidebar(props: Props) {
  const { tasks, board, onBoard, onNew, query } = props;
  return <aside className="workspace-home">
    <HomeHeader {...props} />
    <div className="sidebar-view-switch" role="group" aria-label="任务视图">
      <button className={"view-switch-item" + (board ? "" : " is-active")}
        aria-pressed={!board} onClick={() => onBoard(false)}><ListTodo size={16} />项目列表</button>
      <button className={"view-switch-item" + (board ? " is-active" : "")}
        aria-pressed={board} onClick={() => onBoard(true)}><KanbanSquare size={16} />看板</button>
    </div>
    {tasks.error && <button className="empty-hint is-error" onClick={() => void tasks.refresh()}>
      {tasks.error} · 点击重试</button>}
    <div className="project-scroll" hidden={board}>
      {!tasks.tasks.length && !tasks.error && <div className="empty-hint">
        {tasks.loading ? "加载中…" : query ? "未找到相关任务" : "还没有任务，点击右下角新建"}
      </div>}
      <TaskList {...props} tasks={tasks.tasks} />
      {!board && tasks.more && <More data={tasks} />}
    </div>
    {board && <>
      {tasks.more && <More data={tasks} />}
      <TaskBoard tasks={tasks.tasks} onPick={props.onPick} onMore={props.onMore} />
    </>}
    <button className="new-task" title="新建任务" onClick={() => onNew()}><Plus size={21} />新建</button>
  </aside>;
}

function More({ data }: { data: UseTasksResult }) {
  return <button className="load-more" onClick={data.loadMore} disabled={data.loading}>
    {data.loading ? "加载中…" : "加载更多"}
  </button>;
}
