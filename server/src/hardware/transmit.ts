// 本机和定向请求共享模板、设备身份与租约检查，只提交一次。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import {verifyTrust,type Program} from "./delegations.js";
import type {HardwareHost} from "./host.js";
import type {StationLedger,Instance} from "./ledger.js";
import {bindings} from "./operations.js";
import {templateDigest} from "./templates.js";

const denied={status:403,body:{error:"DELEGATION_DENIED"}};

/** 受理意图与扣次同时落盘。未知的发送结果仅允许查询。 */
export async function transmit(home:string,program:Program,caller:Instance & {generation?:string},ledger:StationLedger,
  hardware:HardwareHost,data:Record<string,unknown>) {
  const {id,delegationId,taskId,resource,project,action,template}=data;
  const digest=templateDigest(action,template);
  if (!digest || (action!=="uart.send" && action!=="can.send") || typeof delegationId!=="string"
    || typeof id!=="string" || !/^[a-zA-Z0-9_-]{1,96}$/.test(id) || Object.keys(data).length!==7) return denied;
  const check=()=>verifyTrust(home,program,caller.nodeId,caller.memberId,caller.generation);
  const trust=await check();
  const grant=ledger.delegation(program,delegationId);
  if (!grant || !trust || grant.taskId!==taskId) return denied;
  const scope=grant.scope;
  if (scope.action!==action || scope.project!==project || scope.resource!==resource || scope.templateDigest!==digest
    || scope.ownerId!==program.ownerId || scope.trust!==trust || scope.callerNodeId!==caller.nodeId
    || scope.callerMemberId!==caller.memberId) return denied;
  const old=ledger.get(program,id);
  if (old) return old.action===action && old.delegationId===delegationId && old.templateDigest===digest
    ? {status:200,body:old} : {status:409,body:{error:"OPERATION_CONFLICT"}};
  const resources=bindings(home,program.memberId);
  if (!resources.some(b=>b.resource===resource && b.physical===scope.physical && (action==="can.send"?b.pcan:b.uart))) return denied;
  const receipt=ledger.admit(program,{id,action,resource:scope.resource,taskId:grant.taskId,ttlMs:scope.maxMs,
    templateDigest:digest,reception:"unverified"},grant);
  if(!receipt || receipt.action!==action) return denied;
  let held=false;
  try {
    const state=await hardware.reserve(id,scope.resource,scope.maxMs,resources.map(({resource,physical})=>({resource,physical})));
    if (state!=="reserved") {
      receipt.state="failed";
      receipt.reason=state;
    } else {
      held=true;
      if (await check()!==trust || ledger.delegation(program,grant.id)?.revokedAt!==null
        || Date.now()>=receipt.expiresAt || Date.now()<receipt.createdAt) receipt.state="cancelled";
      else {
        const result=await hardware.transmit(id,scope.resource,action,template);
        if(result==="accepted"){
          receipt.state="succeeded";
          receipt.driverAccepted=true;
          if(action==="can.send") receipt.listeningRestored=true;
        } else {
          receipt.state=["SEND_UNKNOWN","RESTORE_UNKNOWN","ALREADY_ATTEMPTED"].includes(result)?"unknown":"failed";
          receipt.reason=result;
        }
      }
    }
  } catch {receipt.state="unknown";receipt.reason="SEND_UNKNOWN";}
  finally {
    if(held && !await hardware.release(id,scope.resource).catch(()=>false)) receipt.cancel="unknown";
  }
  return {status:200,body:ledger.save(receipt)};
}
