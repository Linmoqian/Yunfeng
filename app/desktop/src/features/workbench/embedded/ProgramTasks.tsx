/* 团队程序详情按可见任务范围打开嵌入式工作台。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { MemberCard } from "../services/collaborationService";
import type { TaskState } from "../../../services/taskService";
import styles from "./Instruments.module.css";

type Navigation = {
  tasks: Pick<TaskState, "id" | "title" | "status">[];
  members: MemberCard[];
  current: string | null;
  loading?: boolean;
  onOpen: (id: string) => void;
};
export const ProgramContext = createContext<Navigation | null>(null);

export function ProgramNavigation({ children, ...value }: Navigation & { children: ReactNode }) {
  const params = new URLSearchParams(window.location.search);
  const missing = !value.loading && value.current && params.get("task") === value.current
    && params.get("view") === "embedded" && !value.tasks.some(task => task.id === value.current && task.status !== "archived");
  return <ProgramContext.Provider value={value}>
    {children}
    {missing && <div className={styles.notice} role="alert">目标任务不可用，请核对任务链接或访问权限。</div>}
  </ProgramContext.Provider>;
}

type List = { taskIds: string[]; incomplete?: boolean };

export function ProgramTasks({ member }: { member: MemberCard }) {
  const state = useContext(ProgramContext);
  const [result, setResult] = useState<List | null>();
  const [saving, save] = useState(false);
  const [failed, fail] = useState(false);
  const instance = "/" + encodeURIComponent(member.nodeId) + "/" + encodeURIComponent(member.id);
  useEffect(() => {
    const request = new AbortController();
    setResult(undefined);
    fetch("/api/hardware/related" + instance, { signal: request.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) return null;
        const list = await response.json();
        return Array.isArray(list?.taskIds) ? list as List : null;
      }).catch(() => null).then(list => { if (!request.signal.aborted) setResult(list); });
    return () => request.abort();
  }, [instance]);
  if (!state) return null;
  const related = state.tasks.filter(t => t.status !== "archived" && result?.taskIds.includes(t.id));
  const current = state.tasks.find(t => t.id === state.current && t.status !== "archived");
  const linked = current && result?.taskIds.includes(current.id);
  async function toggle() {
    if (!current || !result || saving) return;
    save(true);
    fail(false);
    try {
      const response = await fetch("/api/hardware/workspaces/" + encodeURIComponent(current.id) + instance, {
        method: linked ? "DELETE" : "POST", headers: { "Content-Type": "application/json" },
      });
      if (!response.ok) throw Error("关联失败");
      const value = await response.json();
      const found = value.version === 1 && value.programs.some((p: {nodeId:string;memberId:string}) =>
        p.nodeId === member.nodeId && p.memberId === member.id);
      if (value.version !== 1 || found === linked) throw Error("关联状态未更新");
      setResult({ ...result, taskIds: found ? result.taskIds.concat(current.id) : result.taskIds.filter(id => id !== current.id) });
      window.dispatchEvent(new Event("yunfeng-program-links"));
    } catch { fail(true); }
    finally { save(false); }
  }
  function open(id: string) {
    const url = new URL(window.location.href);
    url.search = new URLSearchParams({ task: id, view: "embedded", node: member.nodeId, program: member.id }).toString();
    window.history.pushState(null, "", url);
    state?.onOpen(id);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }
  return <section className={styles.links} aria-label="关联任务">
    <strong>关联任务</strong>
    {result === null && <p>关联记录暂不可用</p>}
    {current && result && <button type="button" disabled={saving || (!linked && !member.profile.enabled)}
      onClick={() => void toggle()}>{linked ? "解除当前任务关联" : "关联当前任务「" + current.title + "」"}</button>}
    {failed && <p role="alert">关联未更新，请检查任务和服务状态。</p>}
    {result?.incomplete && <p>部分关联记录无法读取</p>}
    {result && !related.length && <p>暂无可见的关联任务</p>}
    {related.map(task => <button key={task.id} type="button" onClick={() => open(task.id)}>{task.title}</button>)}
  </section>;
}
