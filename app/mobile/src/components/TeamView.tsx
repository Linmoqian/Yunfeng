/* 按演示成员查看和分配任务，点击任务继续对话
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import { Bot, ChevronDown, UserRound, UserRoundPlus } from "lucide-react";
import type { DemoTeam, Member } from "@/demo/team";
import type { TaskState } from "@/lib/types";
import { folderTitle } from "./TaskList";
import { TaskStatusCapsule } from "./TaskStatusCapsule";

interface Props {
  team: DemoTeam;
  tasks: TaskState[];
  onPick: (task: TaskState) => void;
}

function MemberTasks({ member, team, tasks, onPick }: Props & { member?: Member }) {
  const [expanded, setExpanded] = useState(true);
  const name = member?.name ?? "未分配";
  const Icon = !member ? UserRoundPlus : member.kind === "human" ? UserRound : Bot;
  return <section role="group" aria-label={name} className="member-group">
    <button className="member-heading" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <span className="member-icon"><Icon size={18} /></span>
      <strong>{name}</strong>
      <small>{member?.role}</small>
      <span className="member-count">{tasks.length}</span>
      <ChevronDown size={16} />
    </button>
    {expanded && tasks.map(task => <div className="member-task" key={task.id}>
      <button className="member-open" onClick={() => onPick(task)}>
        <span>{task.title || "未命名任务"}</span>
        <small>{folderTitle(task.cwd)}<TaskStatusCapsule task={task} /></small>
      </button>
      <label className="member-assign">
        <UserRoundPlus size={17} />分配
        <select aria-label={(task.title || "未命名任务") + "的负责人"} value={member?.name ?? ""}
          onChange={event => team.assign(task.id, event.target.value)}>
          <option value="">未分配</option>
          {team.members.map(person => <option key={person.name}>{person.name}</option>)}
        </select>
      </label>
    </div>)}
    {expanded && !tasks.length && <p>暂无任务</p>}
  </section>;
}

export function TeamView({ team, tasks, onPick }: Props) {
  const unassigned = tasks.filter(task => !team.owner(task.id));
  return <div className="team-view">
    {team.members.map(member => <MemberTasks key={member.name} member={member} team={team}
      tasks={tasks.filter(task => team.owner(task.id) === member.name)} onPick={onPick} />)}
    {!!unassigned.length && <MemberTasks team={team} tasks={unassigned} onPick={onPick} />}
  </div>;
}
