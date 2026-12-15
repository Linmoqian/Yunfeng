// 从已认证的团队定向收件队列读取请求，查询与取消按调用者和原委托隔离。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import type { HardwareHost } from "./host.js";
import type { StationLedger } from "./ledger.js";
import { invoke, verifyTrust, type Program } from "./delegations.js";
import { cancel, readUart, refresh, revokeGrant } from "./operations.js";
import { transmit } from "./transmit.js";
import { flash } from "./flash.js";
import { transfer } from "./transfer.js";
import { executeSequence } from "./sequence.js";

const denied = { status:403,body:{error:"DELEGATION_DENIED"} };
const uuid = (x:unknown): x is string => typeof x === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);

/** 只有本机站点管理入口可投递。调用者身份来自外层认证信封，绝不取自业务参数。 */
export async function receive(envelope: Record<string,unknown> | undefined, program: Program, home: string,
  ledger: StationLedger, hardware: HardwareHost) {
  if (!envelope || envelope.program !== program.memberId) return denied;
  const {nodeId,memberId,generation,request} = envelope;
  if (!uuid(nodeId) || nodeId === program.nodeId || !uuid(memberId) || !uuid(generation)
    || !request || typeof request !== "object" || Array.isArray(request)) return denied;
  const {method,...data} = request as Record<string,unknown>;
  const caller={nodeId,memberId,generation};
  if (method === "send") return transmit(home,program,caller,ledger,hardware,data);
  if (method === "invoke") return invoke(data,caller,program,home,ledger,hardware);
  if (typeof data.taskId !== "string" || !/^[a-zA-Z0-9_-]{1,96}$/.test(data.taskId)) return denied;
  const trust = await verifyTrust(home,program,nodeId,memberId,generation);
  if (!trust) return denied;
  if (method === "channels" || method === "read") {
    const task = data.taskId;
    const allowed = (id:unknown) => {
      if (typeof id !== "string") return false;
      const op = ledger.get(program,id);
      if (op?.callerNodeId !== nodeId || op.callerMemberId !== memberId || op.taskId !== task
        || !op.delegationId || (op.action !== "uart.capture" && op.action!=="can.capture")) return false;
      const grant = ledger.delegation(program,op.delegationId);
      return grant && grant.scope.trust === trust && grant.scope.ownerId === program.ownerId
        && grant.revokedAt === null && grant.expiresAt > Date.now() && grant.createdAt <= Date.now();
    };
    if (method === "channels" && Object.keys(data).length === 1) {
      const channels = ledger.channels(program,task,hardware.session).filter(row=>allowed(row.id));
      return {status:200,body:{nodeId:program.nodeId,memberId:program.memberId,taskId:task,channels}};
    }
    if (method !== "read" || Object.keys(data).length !== 3 || typeof data.id !== "string"
      || typeof data.after !== "number" || !Number.isSafeInteger(data.after) || data.after < 0 || !allowed(data.id)) return denied;
    const reply = await readUart(program,data.id,task,data.after,ledger,hardware);
    return reply.status === 200 && allowed(data.id)
      ? {status:200,body:{...reply.body,stationMs:Date.now()}} : denied;
  }
  if (!uuid(data.delegationId) || typeof data.id !== "string") return denied;
  const grant = ledger.delegation(program,data.delegationId);
  if (grant?.scope.trust !== trust || grant.scope.ownerId !== program.ownerId
    || grant.scope.callerMemberId !== memberId || grant.scope.callerNodeId !== nodeId) return denied;
  if (method === "revoke" && Object.keys(data).length === 3 && data.id === grant.id && data.taskId === grant.taskId) {
    const revoked = await revokeGrant(program,grant.id,ledger,hardware);
    if (!revoked?.revokedAt) return denied;
    return {status:200,body:{nodeId:program.nodeId,memberId:program.memberId,taskId:grant.taskId,id:grant.id,
      delegationId:grant.id,callerNodeId:nodeId,state:"revoked",revokedAt:revoked.revokedAt}};
  }
  if (method==="flash") return flash(home,program,ledger,hardware,grant,data,()=>verifyTrust(home,program,nodeId,memberId,generation));
  const receipt = ledger.get(program,data.id);
  if (method === "sequence" && Object.keys(data).length === 4 && data.taskId === grant.taskId) {
    return executeSequence(program,grant,home,ledger,hardware,data.id,data.digest,()=>verifyTrust(home,program,nodeId,memberId,generation));
  }
  if (method === "put" || method === "transfer-status") {
    return transfer(home,program,ledger,grant,receipt,method,data);
  }
  if ((method !== "operation" && method !== "cancel") || Object.keys(data).length !== 3) return denied;
  if (!receipt || receipt.callerNodeId !== nodeId || receipt.callerMemberId !== memberId
    || receipt.delegationId !== grant.id || receipt.taskId !== data.taskId) return denied;
  const current = await refresh(receipt,ledger,hardware);
  if (method === "cancel") return cancel(current,ledger,hardware);
  return {status:200,body:current};
}
