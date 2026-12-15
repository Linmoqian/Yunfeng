// 只在复位成功后新开串口，依据完整版本行独立验收启动。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash,randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { HardwareHost } from "./host.js";
import type { Receipt } from "./ledger.js";
import { bindings } from "./operations.js";

export type Boot={state:"passed"|"failed"|"unverified";resource:string;at:number;
  clockId?:string;seq?:number;timeUs?:number;digest?:string;reason?:string};

export async function observeBoot(home:string,hardware:HardwareHost,write:Receipt,
  config:{uart:string;baud:number},physical:string,expected:string,buildId:string,allowed:()=>boolean):Promise<Boot> {
  const resource=config.uart;
  const missing=(reason:string):Boot=>({state:"unverified",resource,at:Date.now(),reason});
  const ttlMs=Math.min(5000,write.expiresAt-Date.now());
  if (ttlMs<1 || !allowed()) return missing("AUTHORITY_LOST");
  const resources=bindings(home,write.memberId);
  if (!resources.some(r=>r.resource===resource && r.uart && r.physical===physical)) return missing("DEVICE_MISMATCH");
  const id=randomUUID(),until=performance.now()+ttlMs;
  if (await hardware.reserve(id,resource,ttlMs,resources.map(({resource,physical})=>({resource,physical})))!=="reserved") return missing("RESOURCE_BUSY");
  try {
    if (!allowed()) return missing("AUTHORITY_LOST");
    const opened=await hardware.openUart(id,resource,config.baud);
    if (opened!=="connected") return missing(opened);
    const pos=expected.lastIndexOf(buildId);
    const prefix=expected.slice(0,pos),suffix=expected.slice(pos+buildId.length);
    let cursor=0,partial="";
    while(performance.now()<until) {
      const batch=await hardware.uart(id,resource,cursor);
      if (!allowed()) return missing("AUTHORITY_LOST");
      if (batch.gap || batch.disconnected) return missing("CAPTURE_GAP");
      for(const row of batch.rows) {
        const lines=(partial+row.text).split("\n");
        partial=lines.pop()??"";
        if (partial.length>4096) return missing("LINE_TOO_LONG");
        for(const raw of lines) {
          const line=raw.replace(/\r$/,"");
          const version=line.slice(prefix.length,line.length-suffix.length);
          if (line!==expected && (!(prefix || suffix) || !line.startsWith(prefix) || !line.endsWith(suffix)
            || !/^[A-Za-z0-9_-]{1,96}$/.test(version))) continue;
          return {state:line===expected?"passed":"failed",resource,clockId:hardware.clockId,seq:row.seq,timeUs:row.timeUs,at:Date.now(),
            digest:createHash("sha256").update(line).digest("hex")};
        }
      }
      cursor=batch.cursor;
      if (!batch.rows.length) await delay(40);
    }
    return missing("NO_MARKER");
  } finally { await hardware.release(id,resource).catch(()=>false); }
}
