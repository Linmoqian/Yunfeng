// 仅从已指定的发起站读取当前任务与程序匹配的固件回执。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { existsSync,readdirSync,readFileSync } from "node:fs";
import { join } from "node:path";
import type { Instance } from "./ledger.js";

export function writeHistory(home:string|undefined,taskId:string,{nodeId,memberId}:Instance) {
  if (!home) return [];
  const hash=createHash("sha256").update(JSON.stringify([taskId,nodeId,memberId])).digest("hex");
  const dir=join(home,"receipts",hash);
  if (!existsSync(dir)) return [];
  const rows=[];
  for(const file of readdirSync(dir)){
    if(!/^[0-9a-f]{64}\.json$/.test(file)) continue;
    const row=JSON.parse(readFileSync(join(dir,file),"utf8"));
    if (row.taskId!==taskId || row.memberId!==memberId || row.nodeId!==nodeId || row.action!=="firmware.flash"
      || !Number.isSafeInteger(row.createdAt) || !["STM32F407","ESP32-S3"].includes(row.board)
      || !/^[a-f0-9]{64}$/.test(row.digest) || ![row.id,row.buildId,row.stage,row.state].every(v=>
        typeof v==="string" && /^[a-zA-Z0-9_-]{1,96}$/.test(v))) throw Error("INVALID_RECEIPT");
    rows.push(row);
  }
  return rows.sort((a,b)=>b.createdAt-a.createdAt).slice(0,128);
}
