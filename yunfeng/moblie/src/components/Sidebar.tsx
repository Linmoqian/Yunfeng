/* 设备、协作、项目和会话导航，底部固定新会话与设置
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import { ChevronDown, Ellipsis, KanbanSquare, Plus, Search, SquarePen, Terminal, UserRound, Users, X } from "lucide-react";
import type { UseTasksResult } from "@/hooks/useTasks";
import { MapleMark } from "./MapleMark";
import { TaskList, type TaskActions } from "./TaskList";
import { WindowControls } from "./WindowControls";

export type Tool = "files" | "terminal";
export type Panel = "computers" | "team" | Tool | "settings" | "pair";
interface Props extends TaskActions {
  tasks: UseTasksResult;
  activeId?: string;
  computer: string;
  online: boolean | null;
  demo: boolean;
  onView: (view: "board" | "team") => void;
  query: string;
  onQuery: (value: string) => void;
  onPanel: (panel: Panel) => void;
}

export function Sidebar(props: Props) {
  const { tasks, computer, online, onView, onNew, query, onQuery, onPanel } = props;
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const [projects, expand] = useState(true);
  return <aside className="workspace-home" aria-label="设备与项目">
    <header className="drawer-brand" data-tauri-drag-region>
      <WindowControls /><MapleMark size={23} />云枫
      {props.demo && <small>演示数据</small>}
    </header>
    <div className="project-scroll">
      <section className="drawer-devices drawer-nav">
        <h2>设备</h2>
        <button onClick={() => onPanel("computers")} title="选择电脑">
          <i className="device-dot" data-online={String(online)}
            aria-label={online === null ? "连接中" : online ? "在线" : "离线"} />
          <span>{computer}</span>
        </button>
        <button onClick={() => onPanel("pair")}><Plus size={17} />配对设备</button>
      </section>
      <nav className="drawer-views drawer-nav" aria-label="协作">
        <button onClick={() => onView("board")}><KanbanSquare size={17} />看板</button>
        <button onClick={() => onView("team")}><Users size={17} />团队</button>
      </nav>
      <div className="group-toolbar">
        <button onClick={() => expand(!projects)} aria-expanded={projects}>项目<ChevronDown size={14} /></button>
        <button className="icon-button" title="项目选项" aria-expanded={menu}
          onClick={() => setMenu(!menu)}><Ellipsis size={18} /></button>
        <button className="icon-button" title="新建任务" onClick={() => onNew()}><Plus size={19} /></button>
      </div>
      {menu && <div className="drawer-tools">
        <button onClick={() => { setSearch(true); expand(true); setMenu(false); }}><Search size={15} />搜索</button>
        <button onClick={() => { onPanel("terminal"); setMenu(false); }}><Terminal size={15} />终端</button>
      </div>}
      {search && <div className="drawer-search">
        <Search size={16} />
        <input autoFocus aria-label="搜索任务" placeholder="搜索任务或项目" value={query}
          onChange={e => onQuery(e.target.value)}
          onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); onQuery(""); setSearch(false); } }} />
        <button className="icon-button" title="关闭搜索" onClick={() => { onQuery(""); setSearch(false); }}><X size={16} /></button>
      </div>}
      <div hidden={!projects}>
        {tasks.error && <button className="empty-hint is-error" onClick={() => void tasks.refresh()}>
          {tasks.error} · 点击重试</button>}
        {!tasks.tasks.length && !tasks.error && <div className="empty-hint">
          {tasks.loading ? "加载中…" : query ? "未找到相关任务" : "还没有任务，点击下方新会话"}
        </div>}
        <TaskList {...props} tasks={tasks.tasks} />
        {tasks.more && <button className="load-more" onClick={tasks.loadMore} disabled={tasks.loading}>
          {tasks.loading ? "加载中…" : "加载更多"}
        </button>}
      </div>
    </div>
    <footer className="drawer-footer">
      <button className="new-task" onClick={() => onNew()}><SquarePen size={17} />新会话</button>
      <button className="profile" title="设置" onClick={() => onPanel("settings")}><UserRound size={19} /></button>
    </footer>
  </aside>;
}
