// 只执行设备端批准的有序清单，逐步扣次，前置结果未知或撤权即停止。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { setTimeout as delay } from "node:timers/promises";
import type { Delegation, Program } from "./delegations.js";
import type { HardwareHost } from "./host.js";
import type { Reservation, StationLedger } from "./ledger.js";
import { bindings, cancel, dispatch, parseOperation, refresh } from "./operations.js";

export type Approved = {id:string;steps:Reservation[]};
const denied = {status:403,body:{error:"DELEGATION_DENIED"}};

export function parseSequence(value:unknown,taskId:string,resource:string,maxMs:number,count:number,uart:boolean,pcan=false) {
  if (!value || typeof value !== "object" || Object.keys(value).length!==2 || !("id" in value)
    || typeof value.id !== "string" || !/^[a-zA-Z0-9_-]{1,96}$/.test(value.id) || !("steps" in value)
    || !Array.isArray(value.steps) || value.steps.length!==count || count>8) return;
  const steps:Reservation[]=[];
  const ids=new Set([value.id]);
  let elapsed=0;
  for (const row of value.steps) {
    if (!row || typeof row!=="object" || "taskId" in row || "resource" in row) return;
    const step=parseOperation({...row,taskId,resource});
    if (!step || ids.has(step.id) || (step.action==="uart.capture" && !uart) || (step.action==="can.capture" && !pcan)) return;
    elapsed+=step.ttlMs;
    if (elapsed>maxMs) return;
    steps.push(step);
    ids.add(step.id);
  }
  return {id:value.id,steps};
}

/** 清单由所有者预先登记，发起者只能按原号和摘要启动或查询。 */
export function executeSequence(program:Program,grant:Delegation,home:string,ledger:StationLedger,hardware:HardwareHost,
  id:string,digest:unknown,trust:()=>Promise<string|undefined>) {
  const {sequence,sequenceDigest,callerMemberId,callerNodeId,resource,project,maxMs,physical}=grant.scope;
  if (!sequence || !sequenceDigest || sequence.id!==id || digest!==sequenceDigest) return denied;
  const instance={nodeId:program.nodeId,memberId:program.memberId};
  const old=ledger.get(instance,id);
  if (old) return old.delegationId===grant.id && old.action==="sequence" && old.sequenceDigest===digest
    ? {status:200,body:old} : {status:409,body:{error:"OPERATION_CONFLICT"}};
  if (grant.revokedAt!==null || grant.remaining!==sequence.steps.length || grant.createdAt>Date.now()
    || grant.expiresAt<Date.now()+maxMs || sequence.steps.some(step=>ledger.get(program,step.id))) return denied;
  const intent=ledger.begin(instance,{id,taskId:grant.taskId,action:"sequence",resource,ttlMs:maxMs,project,
    sequenceDigest,steps:sequence.steps.map(step=>step.id),delegationId:grant.id,callerMemberId,callerNodeId});
  const receipt=ledger.save({...intent,state:"running"});
  const active=()=>ledger.get(instance,id)?.state==="running";
  function end(state:"unknown"|"failed"|"succeeded"|"cancelled",reason?:string) {
    const row=ledger.get(instance,id);
    if (row?.state==="running") ledger.save({...row,state,reason});
  }
  async function run(steps:Reservation[]) {
    for (const step of steps) {
      const currentTrust=await trust();
      const latest=ledger.delegation(instance,grant.id);
      const resources=bindings(home,instance.memberId);
      if (!active()) return;
      if (currentTrust!==grant.scope.trust || !latest || latest.revokedAt!==null
        || !resources.some(row=>row.resource===resource && row.physical===physical && (step.action!=="uart.capture" || row.uart) && (step.action!=="can.capture" || row.pcan))) {
        return end("cancelled","AUTHORITY_LOST");
      }
      if (ledger.get(instance,step.id) || Date.now()+step.ttlMs>receipt.expiresAt) return end("failed","STEP_UNAVAILABLE");
      const admitted=ledger.admit(instance,step,latest);
      if (!admitted || receipt.action!=="sequence") return end("failed","STEP_DENIED");
      ledger.save({...receipt,current:step.id});
      let result=(await dispatch(admitted,resources,ledger,hardware)).body;
      while (result.state==="running") {
        if (!active()) { await cancel(result,ledger,hardware); return; }
        await delay(Math.max(10,Math.min(250,result.expiresAt-Date.now()+10)));
        result=await refresh(result,ledger,hardware);
        if (result.state==="running" && Date.now()>result.expiresAt+2000) {
          await cancel(result,ledger,hardware);
          return end("unknown","STEP_TIMEOUT");
        }
      }
      if (result.state!=="succeeded") return end(result.state==="unknown"?"unknown":"failed","STEP_INCOMPLETE");
    }
    end("succeeded");
  }
  void run(sequence.steps).catch(()=>end("unknown","STEP_UNKNOWN"));
  return {status:200,body:receipt};
}
