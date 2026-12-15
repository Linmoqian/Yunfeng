// 从已认证的团队定向收件队列读取请求，查询与取消按调用者和原委托隔离。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import type { HardwareHost } from "./host.js";
import type { StationLedger } from "./ledger.js";
import { invoke, verifyTrust, type Program } from "./delegations.js";
import { cancel, refresh } from "./operations.js";
import { transfer } from "./transfer.js";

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
  if (method === "invoke") return invoke(data,caller,program,home,ledger,hardware);
  if (!uuid(data.delegationId) || typeof data.id !== "string" || typeof data.taskId !== "string") return denied;
  const trust = await verifyTrust(home,program,nodeId,memberId,generation);
  const grant = ledger.delegation(program,data.delegationId);
  if (!trust || grant?.scope.trust !== trust || grant.scope.ownerId !== program.ownerId
    || grant.scope.callerMemberId !== memberId || grant.scope.callerNodeId !== nodeId) return denied;
  const receipt = ledger.get(program,data.id);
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
