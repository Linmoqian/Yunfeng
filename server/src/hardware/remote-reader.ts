// 按任务定向拉取远端通道，合并相同在途游标并为控制请求留出容量。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { RouteResult } from "../routes.js";
import type { Instance } from "./ledger.js";
import { parseUartBatch } from "./host.js";

type Local = {node:string;nodePid:number};
const inFlight = new Map<string,Promise<RouteResult>>();
const unavailable = {status:503,body:{error:"STATION_UNAVAILABLE"}};
const missing = {status:404,body:{error:"CAPTURE_NOT_FOUND"}};
const ok = (body:object) => ({status:200,headers:{"Cache-Control":"no-store"},body});
const valid = (x:unknown) => typeof x === "string" && /^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,95}$/.test(x);

async function read(home:string, runtime:Local, {nodeId,memberId}:Instance, taskId:string, tail:string[]) {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(runtime.node)
    || !Number.isSafeInteger(runtime.nodePid) || runtime.nodePid <= 0) return unavailable;
  process.kill(runtime.nodePid,0);
  const token = await readFile(join(home,"team","control.token"),"utf8");
  const signal = AbortSignal.timeout(3500);
  async function control(message:object) {
    const response = await fetch(runtime.node+"/v1/local",{method:"POST",signal,redirect:"error",
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},
      body:JSON.stringify({action:"programTransport",peer:nodeId,program:memberId,...message})});
    if (!response.ok) throw Error("TEAM_UNAVAILABLE");
    return await response.json() as Record<string,unknown>;
  }
  const after = Number(tail[1]);
  const request = tail.length ? {method:"read",id:tail[0],taskId,after} : {method:"channels",taskId};
  const start = Date.now();
  const {key} = await control({method:"send",request});
  if (typeof key !== "string") return unavailable;
  while (!signal.aborted) {
    await delay(100,undefined,{signal});
    const reply = await control({method:"poll",key});
    if (reply.key !== key) return unavailable;
    if (reply.pending === true) continue;
    const result = reply.result as {status:number;body:Record<string,unknown>};
    if (result?.status === 403 || result?.status === 404) return missing;
    const data = result?.body;
    if (result?.status !== 200 || data?.nodeId !== nodeId || data.memberId !== memberId || data.taskId !== taskId) return unavailable;
    if (!tail.length) {
      if (!Array.isArray(data.channels) || data.channels.length > 128) return unavailable;
      const channels = data.channels.map(({id,resource,baud,kind})=>{
        if (!valid(id) || !valid(resource) || !Number.isInteger(baud) || baud < 300 || baud > 4000000) throw Error("INVALID_CHANNEL");
        return {id,resource,baud,...(kind==="can"?{kind}:{})};
      });
      return ok({nodeId,memberId,taskId,channels});
    }
    const end = Date.now();
    if (data.id !== tail[0] || !valid(data.resource) || typeof data.stationMs !== "number"
      || !Number.isSafeInteger(data.stationMs) || end < start) return unavailable;
    const clock = {offsetMs:data.stationMs-Math.round((start+end)/2),uncertaintyMs:Math.ceil((end-start)/2)+1};
    return ok({nodeId,memberId,taskId,id:data.id,resource:data.resource,clock,clockId:typeof data.clockId==="string"?data.clockId:undefined,...parseUartBatch(data,after)});
  }
  return unavailable;
}

export function remoteRead(home:string,runtime:Local,ids:Instance,task:string,tail:string[]) {
  const key = JSON.stringify([home,runtime.nodePid,ids.nodeId,ids.memberId,task,...tail]);
  const pending = inFlight.get(key);
  if (pending) return pending;
  if (inFlight.size >= 8) return unavailable;
  const promise = read(home,runtime,ids,task,tail).finally(()=>inFlight.delete(key));
  inFlight.set(key,promise);
  return promise;
}
