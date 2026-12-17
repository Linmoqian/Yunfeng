// 在当前任务核对本机主体的登记声明、实际授权与记忆来源。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { useEffect, useState } from "react";
import { Button } from "antd";
import { availableAgents, postRuntime, type ProjectAgent } from "../../../services/runtimeService";
import type { TaskState } from "../../../services/taskService";
import { TaskMemory } from "./TaskMemory";

const roles: Record<string, string> = {
  goal: "职责", subscription: "订阅", model: "模型", tool: "工具", skill: "技能",
  knowledge: "知识", budget: "预算", device: "设备", resource: "资源",
};
const uses: Record<string, string> = {
  read: "读取", model: "模型调用", process: "处理", share: "共享", persist: "保存", export: "导出", publish: "发布",
};
type Props = { task: TaskState; offline?: boolean };

function Declarations({ profile }: { profile: ProjectAgent }) {
  const pending = new Set(profile.availability.map(row => row.kind + ":" + row.ref));
  return <>
    <strong>{profile.name} · 本机登记 v{profile.version}</strong>
    <p>按需启动，以下为声明，不授予执行权限。</p>
    {profile.declarations.map(item => {
      const key = item.kind + ":" + item.ref;
      return <p key={key}>{roles[item.kind]} · {item.ref} · v{item.version}{pending.has(key) && " · 待核验"}</p>;
    })}
  </>;
}

function Profile({ task, offline }: Props) {
  const [profile, setProfile] = useState<ProjectAgent | null>();
  const id = task.runtime!.agentId;
  useEffect(() => {
    if (offline || id === "local") return;
    const controller = new AbortController();
    void availableAgents(task.cwd, controller.signal).then(agents => {
      if (!controller.signal.aborted) setProfile(agents.find(row => row.id === id) ?? null);
    }).catch(() => { if (!controller.signal.aborted) setProfile(null); });
    return () => controller.abort();
  }, [task.cwd, id, offline]);
  if (id === "local") return <p>默认本机 · 沿用当前任务的权限</p>;
  if (offline || profile === null) return <p>无法核实当前项目的主体档案。</p>;
  if (profile?.id !== id) return <p>正在核对主体…</p>;
  return <Declarations profile={profile} />;
}

function CurrentTrust({ task, offline }: Props) {
  const grant = task.autonomy?.authority?.trust;
  const [revoked, setRevoked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!grant || grant.taskId !== task.id || grant.subject !== task.runtime?.agentId) return null;
  async function revoke() {
    setBusy(true); setError("");
    try {
      const result = await postRuntime<{ revokedAt: string }>("authority",
        { action: "revoke", taskId: task.id, trustId: grant!.id, expectedVersion: task.runtime!.version });
      if (!result.revokedAt) throw Error("尚未取得撤销回执，请重新核对");
      setRevoked(true);
    } catch (e) { setError(e instanceof Error ? e.message : "请核对当前授权"); }
    finally { setBusy(false); }
  }
  return <>
    <p>本任务信任 · {grant.scope.risk} · 已用 {grant.used} / {grant.maxUses} · 到期 {grant.expiresAt}</p>
    {revoked || grant.revokedAt ? <p role="status">信任已撤销，请核对在途作业。</p>
      : <Button size="small" disabled={offline || !task.serviceGeneration} loading={busy} onClick={revoke}>撤销任务信任</Button>}
    {error && <p role="alert">{error}</p>}
  </>;
}

export function RuntimeAgent(props: Props) {
  const { task } = props;
  const runtime = task.runtime!;
  const policy = task.autonomy?.authority;
  return <section aria-label="主体与运行">
    <p>主体 · {runtime.agentId}</p>
    <Profile {...props} />
    <p>目标 · {runtime.goalId}</p>
    <p>工作流 · {runtime.workflowId}</p>
    <p>任务授权 · {policy ? policy.level + " · " + policy.uses.map(key => uses[key]).join("、") : "未指定级别"}</p>
    {task.memoryUse?.filter(row => row.scope !== "team").map(row =>
      <p key={row.id}>引用记忆 · {row.id}{row.version && " · v" + row.version} · 来源 {row.source}</p>)}
    <CurrentTrust key={policy?.trust?.id} {...props} />
    <TaskMemory {...props} />
  </section>;
}
