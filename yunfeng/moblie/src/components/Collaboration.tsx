/* 看板与团队共用当前电脑的任务、搜索条件和分页
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { ChevronLeft, KanbanSquare, Users } from "lucide-react";
import type { DemoTeam } from "@/demo/team";
import type { UseTasksResult } from "@/hooks/useTasks";
import type { TaskActions } from "./TaskList";
import { WorkspaceHeader } from "./SessionBar";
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
  const board = view === "board";
  return <section className="board-page" aria-label="看板与团队">
    <WorkspaceHeader title={board ? "任务看板" : "团队成员"} computer={computer} demo={!!team}
      navigation={<button className="icon-button drawer-toggle" title="返回侧栏" onClick={onClose}>
        <ChevronLeft size={20} /></button>}>
      <button className="view-switch" onClick={() => onView(board ? "team" : "board")}>
        {board ? <Users size={17} /> : <KanbanSquare size={17} />}{board ? "团队" : "看板"}
      </button>
    </WorkspaceHeader>
    {(query || tasks.more) && <div className="view-context">
      {query && <span>搜索「{query}」</span>}
      {tasks.more && <button disabled={tasks.loading} onClick={tasks.loadMore}>加载更多</button>}
    </div>}
    {tasks.error && <button className="empty-hint is-error" onClick={() => void tasks.refresh()}>
      {tasks.error} · 点击重试</button>}
    {tasks.loading && !tasks.tasks.length ? <p className="empty-hint">加载中…</p> :
      view === "team" && team ? <TeamView team={team} tasks={tasks.tasks} onPick={onPick} /> :
        <TaskBoard tasks={tasks.tasks} onPick={onPick} onMore={onMore} owner={team?.owner} />}
  </section>;
}
