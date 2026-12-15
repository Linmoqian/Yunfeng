// 从设备站本机控制通道核对人员与配对代次，绑定不可扩大的资源范围。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { Instance, StationLedger } from "./ledger.js";
import { requestFields } from "./evidence.js";
import { bindings, dispatch, parseOperation, refresh, revokeGrant } from "./operations.js";
import type { HardwareHost } from "./host.js";
import { registerProfile, profileFor } from "./profile.js";
import { templateDigest } from "./templates.js";
import { parseSequence, type Approved } from "./sequence.js";

export type Program = Instance & { ownerId: string };
export type Scope = {
  ownerId: string; callerNodeId: string; callerMemberId: string; project: string;
  resource: string; physical: string; trust: string; maxMs: number;
  action: "can.capture" | "uart.capture" | "resource.reserve" | "uart.send" | "can.send" | "artifact.receive" | "sequence" | "firmware.receive" | "firmware.flash";
  firmware?:{board:string;recipeDigest:string;profileDigest?:string};
  sequence?:Approved; sequenceDigest?:string;
  baud?: number; templateDigest?: string; artifact?: {digest:string;bytes:number};
};
export type Delegation = {
  id: string; taskId: string; createdAt: number; revokedAt: number | null;
  remaining: number; expiresAt: number; scope: Scope;
};
type Participant = { id: string; nodeId: string; profile: { kind: string; enabled: boolean } };
type Peer = { id: string; fingerprint: string; generation?: string };
type Team = {
  node: {id: string}; ownership?: {ownerId?: string}; snapshot: { participants: Participant[] };
  network?: { trusted: Peer[] };
};

const denied = { status:403, body:{error:"DELEGATION_DENIED"} };
const id = (x:unknown): x is string => typeof x === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);
const name = (x:unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,96}$/.test(x);
const integer = (v:unknown,min:number,max:number): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;

async function snapshot(home: string, program: Program): Promise<Team> {
  const runtime = JSON.parse(await readFile(join(home,"runtime.json"),"utf8"));
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(runtime.node) || runtime.nodeId !== program.nodeId
    || runtime.serverPid !== process.pid || !integer(runtime.nodePid,1,2147483647)) throw Error("INVALID_NODE");
  process.kill(runtime.nodePid,0);
  const token = await readFile(join(home,"team","control.token"),"utf8");
  const response = await fetch(runtime.node+"/v1/local", {
    method:"POST", redirect:"error", signal:AbortSignal.timeout(3500),
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({action:"snapshot"}),
  });
  if (!response.ok) throw Error("TEAM_UNAVAILABLE");
  const team = await response.json() as Team;
  if (!id(program.ownerId) || team.node.id !== program.nodeId || team.ownership?.ownerId !== program.ownerId
    || !active(team,program.nodeId,program.ownerId,["human"])) throw Error("OWNER_CHANGED");
  return team;
}

function active(team: Team, node: string, member: string, kinds: string[]) {
  const rows = team.snapshot.participants.filter(p => p.nodeId === node && p.id === member);
  return rows.length === 1 && rows[0].profile.enabled === true && kinds.includes(rows[0].profile.kind);
}

export async function verifyTrust(home: string, program: Program, callerNodeId: string, callerMemberId: string, generation?: string) {
  const team = await snapshot(home,program);
  if (!active(team,program.nodeId,program.memberId,["program"]) ||
    !active(team,callerNodeId,callerMemberId,["human","agent"])) return;
  if (callerNodeId === program.nodeId) return "local";
  const peer = team.network?.trusted.find(p=>p.id === callerNodeId);
  if (!peer?.generation || !peer.fingerprint || (generation !== undefined && generation !== peer.generation)) return;
  return createHash("sha256").update(JSON.stringify([peer.fingerprint,peer.generation])).digest("hex");
}

export function summary({scope,...rest}: Delegation) {
  const {physical,trust,...visible} = scope;
  return {...rest,...visible};
}

async function issue(home: string, program: Program, data: Record<string,unknown>): Promise<Delegation | undefined> {
  const {callerNodeId,callerMemberId,project,taskId,resource,action,baud,ttlMs,maxMs,count} = data;
  if (!id(callerNodeId) || !id(callerMemberId) || !name(project) || !name(taskId) || !name(resource)
    || (action !== "resource.reserve" && action !== "uart.capture" && action !== "can.capture" && action !== "uart.send" && action !== "can.send" && action !== "artifact.receive" && action !== "sequence" && action !== "firmware.receive" && action !== "firmware.flash")
    || !integer(ttlMs,1,86400000) || !integer(maxMs,1,Math.min(ttlMs,300000)) || !integer(count,1,1000)) return;
  const digest = templateDigest(action,data.template);
  if (Object.keys(data).length !== (action.endsWith(".receive") || action==="firmware.flash" ? 11 : action === "resource.reserve" ? 9 : 10)) return;
  let artifact;
  if (action === "artifact.receive") {
    if (count !== 1 || !integer(data.bytes,1,16777216) || typeof data.digest !== "string" || !/^[a-f0-9]{64}$/.test(data.digest)) return;
    artifact={bytes:data.bytes,digest:data.digest};
  }
  if (action === "can.capture" && (typeof baud!=="number" || ![125000,250000,500000,1000000].includes(baud))) return;
  if (action === "uart.capture" && !integer(baud,300,4000000)) return;
  if ((action === "uart.send" || action === "can.send") && !digest) return;
  const trust = await verifyTrust(home,program,callerNodeId,callerMemberId);
  if (!trust) return;
  const binding = bindings(home,program.memberId).find(item => item.resource === resource);
  if (!binding || (action.startsWith("uart.") && !binding.uart) || (action.startsWith("can.") && !binding.pcan)) return;
  let firmware;
  if (action==="firmware.receive" || action==="firmware.flash") {
    if (!binding.board || (data.board!=="STM32F407" && data.board!=="ESP32-S3")
      || typeof data.recipeDigest!=="string" || !/^[a-f0-9]{64}$/.test(data.recipeDigest)) return;
    const profile=action==="firmware.flash" ? profileFor(home,program,resource) : undefined;
    if (action==="firmware.flash" && (!profile || profile.config.board!==data.board)) return;
    firmware={board:data.board,recipeDigest:data.recipeDigest,...(profile ? {profileDigest:profile.digest} : {})};
  }
  const sequence = action === "sequence" ? parseSequence(data.sequence,taskId,resource,maxMs,count,binding.uart,binding.pcan) : undefined;
  if (action === "sequence" && !sequence) return;
  const createdAt = Date.now();
  return {id:randomUUID(),taskId,createdAt,expiresAt:createdAt+ttlMs,remaining:count,revokedAt:null,
    scope:{ownerId:program.ownerId,callerNodeId,callerMemberId,project,resource,physical:binding.physical,trust,
      maxMs,action,...(typeof baud === "number" ? {baud} : {}),...(digest ? {templateDigest:digest} : {}),
      ...(sequence ? {sequence,sequenceDigest:createHash("sha256").update(JSON.stringify(sequence)).digest("hex")} : {}),
      ...(firmware ? {firmware} : {}),...(artifact ? {artifact} : {})}};
}

export async function checkSend(home: string, program: Program, data: Record<string,unknown>, ledger: StationLedger) {
  const {delegationId,taskId,project,resource,action,template} = data;
  const digest = templateDigest(action,template);
  if (!id(delegationId) || !digest || Object.keys(data).length !== 6) return denied;
  const {nodeId,memberId,ownerId} = program;
  const trust = await verifyTrust(home,program,nodeId,ownerId);
  const grant = ledger.delegation(program,delegationId);
  if (!trust || !grant || grant.taskId !== taskId || grant.remaining < 1 || grant.revokedAt !== null
    || grant.expiresAt <= Date.now() || grant.createdAt > Date.now()) return denied;
  const scope = grant.scope;
  if (scope.ownerId !== ownerId || scope.callerNodeId !== nodeId || scope.callerMemberId !== ownerId
    || scope.trust !== trust || scope.resource !== resource || scope.project !== project
    || scope.action !== action || scope.templateDigest !== digest
    || !bindings(home,memberId).some(row=>row.resource === resource && row.physical === scope.physical
      && (action === "can.send" ? row.pcan : row.uart))) return denied;
  return {status:200,body:{nodeId,memberId,matched:true,executed:false,remaining:grant.remaining}};
}

/** 发起身份由外层已验证的会话确定，不能读取请求中的自报身份。 */
export async function invoke(data: Record<string,unknown>, caller: Instance & {generation?: string}, program: Program, home: string,
  ledger: StationLedger, hardware: HardwareHost) {
  const {delegationId,project,...params} = data;
  const request = parseOperation(params);
  if (!request || !id(delegationId) || !name(project)) return denied;
  const trust = await verifyTrust(home,program,caller.nodeId,caller.memberId,caller.generation).catch(()=>undefined);
  if (!trust) return denied;
  const grant = ledger.delegation(program,delegationId);
  if (!grant || grant.scope.trust !== trust || grant.scope.ownerId !== program.ownerId
    || grant.scope.callerMemberId !== caller.memberId || grant.scope.callerNodeId !== caller.nodeId) return denied;
  const old = ledger.get(program,request.id);
  if (old) {
    if (old.delegationId !== delegationId || old.project !== project || old.taskId !== request.taskId
      || old.resource !== request.resource || old.ttlMs !== request.ttlMs || old.action !== request.action
      || old.baud !== request.baud) return {status:409,body:{error:"OPERATION_CONFLICT"}};
    return {status:200,body:await refresh(old,ledger,hardware)};
  }
  const scope = grant.scope;
  if (grant.taskId !== request.taskId || scope.project !== project || scope.resource !== request.resource
    || scope.action !== request.action || scope.baud !== request.baud || request.ttlMs > scope.maxMs) return denied;
  const resources = bindings(home,program.memberId);
  if (!resources.some(row => row.resource === request.resource && row.physical === scope.physical
    && (request.action !== "uart.capture" || row.uart) && (request.action !== "can.capture" || row.pcan))) return denied;
  const receipt = ledger.admit(program,request,grant);
  return receipt ? dispatch(receipt,resources,ledger,hardware) : denied;
}

/** 只接受经过管理凭据校验的本机调用。程序停用后所有者仍可撤销。 */
export async function manage(req: IncomingMessage, route: string, home: string, program: Program, ledger: StationLedger, hardware:HardwareHost) {
  const { nodeId, memberId } = program;
  if (req.method !== "POST" || req.headers["content-type"] !== "application/json") return denied;
  const body = await requestFields(req).catch(()=>undefined);
  if (!body) return denied;
  if (route === "/hardware/delegations/profile") {
    if (!await verifyTrust(home,program,nodeId,program.ownerId)) return denied;
    const profile=await registerProfile(home,program,body).catch(()=>undefined);
    return profile ? {status:200,body:{nodeId,memberId,...profile}} : denied;
  }
  if (route === "/hardware/delegations") {
    const row = await issue(home,program,body).catch(()=>undefined);
    if (!row) return denied;
    ledger.issue(program,row);
    return {status:200,body:{nodeId,memberId,delegation:summary(row)}};
  }
  const revoke = route.match(/^\/hardware\/delegations\/([^/]+)\/revoke$/);
  if (!revoke || !id(revoke[1]) || Object.keys(body).length || !await snapshot(home,program).catch(()=>null)) return denied;
  const row = await revokeGrant(program,revoke[1],ledger,hardware);
  return row ? {status:200,body:{nodeId,memberId,delegation:summary(row)}} : denied;
}
