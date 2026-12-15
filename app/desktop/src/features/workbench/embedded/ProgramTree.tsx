/* 按宿主和程序双重身份定位工作台，关联本身不代表设备在线。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useContext, useEffect, useState } from "react";
import { collaborationAction, type MemberCard } from "../services/collaborationService";
import { ProgramContext } from "./ProgramTasks";
import styles from "./Instruments.module.css";

type Instance = { nodeId: string; memberId: string };

function target(taskId: string) {
  const params = new URLSearchParams(window.location.search);
  if (params.get("task") !== taskId || (!params.has("node") && !params.has("program"))) return;
  return { nodeId: params.get("node"), memberId: params.get("program") };
}

function usePrograms(taskId: string) {
  const [items, setItems] = useState<Instance[] | null>();
  const [attempt, refresh] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    const retry = () => refresh(n => n + 1);
    window.addEventListener("yunfeng-program-links", retry);
    fetch("/api/hardware/workspaces/" + encodeURIComponent(taskId), { signal: request.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) return null;
        const value = await response.json();
        if (value?.version !== 1 || !Array.isArray(value.programs) || !value.programs.every((p: Instance) =>
          typeof p?.nodeId === "string" && typeof p.memberId === "string")) return null;
        return value.programs as Instance[];
      }).catch(() => null).then(list => { if (!request.signal.aborted) setItems(list); });
    return () => {
      request.abort();
      window.removeEventListener("yunfeng-program-links", retry);
    };
  }, [taskId, attempt]);
  return { items, retry: () => refresh(n => n + 1) };
}

export function useProgramTree(taskId: string) {
  const navigation = useContext(ProgramContext);
  const [selected, select] = useState(() => target(taskId));
  const [snapshot, setSnapshot] = useState<MemberCard[]>([]);
  const { items, retry } = usePrograms(taskId);
  useEffect(() => {
    const restore = () => select(target(taskId));
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [taskId]);
  const members = navigation?.members;
  useEffect(() => {
    if (members?.length || !items?.length) return;
    let current = true;
    void collaborationAction({ action: "snapshot" }).then(data => {
      if (current) setSnapshot(data.participants);
    }).catch(() => { if (current) setSnapshot([]); });
    return () => { current = false; };
  }, [items, members]);
  const visible = (members?.length ? members : snapshot).filter(member =>
    member.profile.kind === "program" && member.profile.enabled &&
    items?.some(p => p.nodeId === member.nodeId && p.memberId === member.id));
  const active = visible.find(m => m.nodeId === selected?.nodeId && m.id === selected?.memberId);
  function choose(member: MemberCard) {
    const url = new URL(window.location.href);
    if (url.searchParams.get("task") !== taskId) return;
    url.searchParams.set("node", member.nodeId);
    url.searchParams.set("program", member.id);
    window.history.replaceState(window.history.state, "", url);
    select(target(taskId));
  }
  const source = active && { taskId, nodeId: active.nodeId, memberId: active.id };
  const tree = <div className={styles.links}>
    <strong>任务程序</strong>
    {items === null && <button type="button" onClick={retry}>关联暂不可用，重试</button>}
    {items && selected && !active && <p role="status">目标程序已失效或未关联，未切换设备。</p>}
    {items && !items.length && <p>在团队的程序成员详情中关联当前任务。</p>}
    {items && items.length > visible.length && <p>部分程序未启用或成员资料不可用。</p>}
    {visible.map(m => <button type="button" key={m.nodeId + m.id} aria-pressed={m === active}
      title={m.nodeId + " / " + m.id} onClick={() => choose(m)}>
      {m.profile.name} · {m.nodeId.slice(0,8)}
    </button>)}
    {active && <p>已定位成员，操作权限由设备站核验。</p>}
  </div>;
  return { source, tree };
}
