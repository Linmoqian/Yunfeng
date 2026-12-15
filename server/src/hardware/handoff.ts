// 交接同一授权主体的串口，保留中断，恢复时沿用原截止时间。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { randomUUID } from "node:crypto";
import type { HardwareHost } from "./host.js";
import type { Receipt,StationLedger,Write } from "./ledger.js";
import { bindings,cancel,dispatch } from "./operations.js";

export async function handoff(home:string,ledger:StationLedger,hardware:HardwareHost,write:Receipt & Write,
  uart:string,fingerprint:string,trust:()=>Promise<string|undefined>) {
  const channel=ledger.channels(write,write.taskId,hardware.session).find(row=>row.resource===uart);
  if (!channel) return;
  const old=ledger.get(write,String(channel.id));
  if (old?.action!=="uart.capture" || old.callerNodeId!==write.callerNodeId || old.callerMemberId!==write.callerMemberId
    || old.project!==write.project || !old.delegationId) return;
  const id=old.delegationId;
  const grant=ledger.delegation(write,id);
  if (grant?.scope.action!=="uart.capture" || grant.scope.physical!==fingerprint || grant.revokedAt!==null
    || grant.scope.trust!==ledger.delegation(write,write.delegationId!)?.scope.trust) return;
  const at=Date.now();
  if ((await cancel(old,ledger,hardware)).body.cancel!=="released") return;
  write.gap={from:old.id,at};
  ledger.save(write);
  return async()=>{
    if (await trust()!==grant.scope.trust || ledger.delegation(write,id)?.revokedAt!==null) return;
    const resources=bindings(home,write.memberId);
    if (!resources.some(r=>r.resource===uart && r.uart && r.physical===fingerprint)) return;
    const ttlMs=Math.min(old.expiresAt,grant.expiresAt)-Date.now();
    if (ttlMs<1 || ttlMs>old.ttlMs) return;
    const {nodeId,memberId,callerNodeId,callerMemberId,project,taskId}=old;
    const next=ledger.begin({nodeId,memberId},{id:randomUUID(),taskId,action:"uart.capture",baud:old.baud,
      resource:uart,ttlMs,delegationId:id,callerMemberId,callerNodeId,project});
    const {body}=await dispatch(next,resources,ledger,hardware);
    if (body.state==="running") write.gap={from:old.id,at,resumeId:next.id,resumedAt:Date.now()};
  };
}
