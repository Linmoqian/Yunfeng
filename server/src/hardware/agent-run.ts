// 从受信站点读取任务分配，只允许调用该任务已批准的清单并回填脱敏回执。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { getTasksDir } from "../task/task-store.js";
import type { Instance } from "./ledger.js";

export type HardwareAction = "submit" | "status";
type Target = Instance & {version:1;taskId:string;agentId:string;callerNodeId:string;generation:string;
  digest:string;delegationId:string;id:string};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const valid = /^[a-zA-Z0-9_-]{1,96}$/;
const denied = () => new Error("HARDWARE_FORBIDDEN");
let configured:string|undefined;

/** 只由任务 Server 启动参数配置，普通只读站点不启用工具。 */
export function configureHardwareAgent(path:string) {
  if (!isAbsolute(path)) throw Error("INVALID_STATION_HOME");
  configured=path;
}

export function agentStation() { return configured; }

function assignment(home:string,taskId:string):Target {
  if (!isAbsolute(home) || !valid.test(taskId)) throw denied();
  try {
    const target=JSON.parse(readFileSync(join(home,"assignments","task-"+taskId+".json"),"utf8")) as Target;
    if (target.version!==1 || target.taskId!==taskId || !valid.test(target.id) || !/^[a-f0-9]{64}$/.test(target.digest)
      || ![target.agentId,target.memberId,target.nodeId,target.generation,target.delegationId,target.callerNodeId]
        .every(x=>typeof x==="string" && uuid.test(x))) throw denied();
    return target;
  } catch { throw denied(); }
}

function checkAuthority(home:string,target:Target) {
  if (JSON.stringify(assignment(home,target.taskId))!==JSON.stringify(target)) throw denied();
  const path=join(home,"revocations.sqlite");
  if (!existsSync(path)) throw denied();
  const db=new DatabaseSync(path,{readOnly:true});
  try {
    if (db.prepare("SELECT 1 FROM requests WHERE grantId=?").get(target.delegationId)) throw denied();
  } finally { db.close(); }
}

function route(home:string,target:Target) {
  const runtime=JSON.parse(readFileSync(join(home,"runtime.json"),"utf8"));
  if (runtime.nodeId!==target.callerNodeId || !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(runtime.node)
    || !Number.isSafeInteger(runtime.nodePid) || runtime.nodePid<=0) throw denied();
  process.kill(runtime.nodePid,0);
  const token=readFileSync(join(home,"team","control.token"),"utf8");
  return async (data:object,signal:AbortSignal)=>{
    const result=await fetch(runtime.node+"/v1/local",{method:"POST",redirect:"error",signal,
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},
      body:JSON.stringify({action:"programTransport",peer:target.nodeId,program:target.memberId,
        agent:target.agentId,generation:target.generation,...data})});
    if (!result.ok) throw denied();
    return result.json() as Promise<{key:string;pending:boolean;result?:{status:number;body:Record<string,unknown>}}>;
  };
}

async function call(home:string,target:Target,submit:boolean,signal:AbortSignal) {
  const {id,taskId,delegationId,digest}=target;
  const control=route(home,target);
  const request=submit ? {method:"sequence",id,taskId,delegationId,digest} : {method:"operation",id,taskId,delegationId};
  const {key}=await control({method:"agentSend",request},signal);
  if (!uuid.test(key)) throw denied();
  for (let n=0;n<50;n++) {
    await delay(120,undefined,{signal});
    const reply=await control({method:"agentPoll",key},signal);
    if (reply.key!==key) throw denied();
    if (reply.pending) continue;
    const result=reply.result;
    if (result?.status!==200) throw denied();
    const row=result.body;
    if (row.nodeId!==target.nodeId || row.memberId!==target.memberId || row.taskId!==taskId
      || row.callerNodeId!==target.callerNodeId || row.callerMemberId!==target.agentId || row.delegationId!==delegationId
      || row.id!==id || row.action!=="sequence" || row.sequenceDigest!==digest || typeof row.state!=="string"
      || !["running","succeeded","interrupted","unknown","cancelled","failed"].includes(row.state)) throw denied();
    return {id,taskId,nodeId:target.nodeId,memberId:target.memberId,agentId:target.agentId,state:row.state,digest};
  }
  throw Error("HARDWARE_RESULT_UNKNOWN");
}

function pathFor(task:string,ids:Instance) {
  return join(getTasksDir(),task,"embedded","runs",ids.nodeId+"-"+ids.memberId+".json");
}

export function taskReceipts(taskId:string,ids:Instance) {
  const path=pathFor(taskId,ids);
  if (!existsSync(path)) return [];
  const items=JSON.parse(readFileSync(path,"utf8"));
  if (!Array.isArray(items) || items.length>128 || !items.every(row=>row.taskId===taskId &&
    row.nodeId===ids.nodeId && row.memberId===ids.memberId)) throw denied();
  return items;
}

export function assignedSequence(taskId:string) {
  if (!configured) return;
  try {
    const {id,digest}=assignment(configured,taskId);
    return {id,digest};
  } catch { return; }
}

export async function hardwareRun(home:string,taskId:string,action:HardwareAction,signal:AbortSignal,guard:()=>void,
  approved?:{id:string;digest:string}) {
  const target=assignment(home,taskId);
  if (approved && (approved.id!==target.id || approved.digest!==target.digest)) throw denied();
  const {getTaskContext}=await import("../task/task-context.js");
  const {linkedProgram}=await import("./workspaces.js");
  let submit=action==="submit";
  for (;;) {
    signal.throwIfAborted();
    guard();
    if (!linkedProgram(taskId,target)) throw denied();
    if (submit) checkAuthority(home,target);
    const row=await call(home,target,submit,signal);
    const path=pathFor(taskId,target);
    const previous=taskReceipts(taskId,target).filter(item=>item.id!==row.id);
    const temp=path+"."+randomUUID();
    mkdirSync(join(path,".."),{recursive:true});
    writeFileSync(temp,JSON.stringify([row,...previous].slice(0,128)),{flag:"wx",mode:0o600});
    renameSync(temp,path);
    await getTaskContext().hub.emit(taskId,"task_updated",{hardware:row});
    guard();
    if (row.state!=="running" || action==="status") return row;
    submit=false;
    await delay(500,undefined,{signal});
  }
}
