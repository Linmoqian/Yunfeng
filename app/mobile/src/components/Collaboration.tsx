/* 看板与团队共用当前电脑的任务、搜索条件和分页
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { ChevronLeft } from "lucide-react";
import type { DemoTeam } from "@/demo/team";
import type { UseTasksResult } from "@/hooks/useTasks";
import type { TaskActions } from "./TaskList";
import { TaskBoard } from "./TaskBoard";
import { TeamView } from "./TeamView";

export type View = "board" | "team";

interface Props extends Pick<TaskActions, "onPick" | "onMore"> {
  view: View;
  onView: (view: View) => void;
  onClose: () => void;
  computer: string;
  team?: DemoTeam;
  tasks: UseTasksResult;
  query: string;
}

export function Collaboration({ view, onView, onClose, computer, team, tasks, query, onPick, onMore }: Props) {
  return <section className="board-page" aria-label="看板与团队">
    <header className="collaboration-bar">
      <button className="icon-button" title="返回侧栏" onClick={onClose}><ChevronLeft size={20} /></button>
      <div className="view-switch">
        <button aria-pressed={view === "board"} onClick={() => onView("board")}>看板</button>
        <button aria-pressed={view === "team"} onClick={() => onView("team")}>团队</button>
      </div>
      {team && <small>演示数据</small>}
    </header>
    <div className="view-context">
      <span>{computer}{query && " · 搜索「" + query + "」"}</span>
      {tasks.more && <button disabled={tasks.loading} onClick={tasks.loadMore}>加载更多</button>}
    </div>
    {tasks.error && <button className="empty-hint is-error" onClick={() => void tasks.refresh()}>
      {tasks.error} · 点击重试</button>}
    {tasks.loading && !tasks.tasks.length ? <p className="empty-hint">加载中…</p> :
      view === "team" && team ? <TeamView team={team} tasks={tasks.tasks} onPick={onPick} /> :
        <TaskBoard tasks={tasks.tasks} onPick={onPick} onMore={onMore} owner={team?.owner} />}
  </section>;
}
