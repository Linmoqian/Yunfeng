// 按委托编号隔离定向文件，完成前核对各分块和整件摘要。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Delegation, Program } from "./delegations.js";
import type { Receipt, StationLedger } from "./ledger.js";
import { bindings } from "./operations.js";
import { firmwareManifest, verifiedImages } from "./firmware.js";

const denied = {status:403,body:{error:"DELEGATION_DENIED"}};
const conflict = {status:409,body:{error:"OPERATION_CONFLICT"}};
const block = 48 * 1024;

export function transfer(home:string, program:Program, ledger:StationLedger, grant:Delegation,
  existing:Receipt|undefined, method:"put"|"transfer-status", data:Record<string,unknown>) {
  const {scope,taskId} = grant;
  const {action,resource} = scope;
  const {id,index,content} = data;
  if ((action !== "artifact.receive" && action !== "firmware.receive") || scope.project !== data.project || taskId !== data.taskId
    || resource !== data.resource || typeof id !== "string" || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,95}$/.test(id)
    || Object.keys(data).length !== (method === "put" ? action==="firmware.receive" ? 11 : 10 : 5)) return denied;
  if (existing && (existing.delegationId !== grant.id || existing.action !== action)) return conflict;
  if (method === "transfer-status") return existing ? {status:200,body:existing} : denied;
  const firmware=action==="firmware.receive" ? firmwareManifest(grant,data) : undefined;
  const artifact=firmware ?? scope.artifact;
  if (!artifact) return denied;
  if (existing && (existing.action!==action || existing.bytes!==artifact.bytes || existing.digest!==artifact.digest
    || JSON.stringify(existing.manifest)!==JSON.stringify(firmware?.manifest))) return conflict;
  const now = Date.now();
  const count = Math.ceil(artifact.bytes / block);
  if (grant.revokedAt !== null || now < grant.createdAt || now >= grant.expiresAt
    || (existing && (existing.expiresAt <= now || existing.createdAt > now || existing.cancel))
    || data.digest !== artifact.digest || data.bytes !== artifact.bytes
    || !bindings(home,program.memberId).some(row=>row.resource === resource && row.physical === scope.physical)
    || typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= count
    || typeof content !== "string" || content.length > 65536) return denied;
  const bytes = Buffer.from(content,"base64");
  if (bytes.length !== Math.min(block,artifact.bytes-index*block) || bytes.toString("base64") !== content
    || createHash("sha256").update(bytes).digest("hex") !== data.chunkDigest) return denied;
  const receipt = existing ?? ledger.admit(program,{id,action,resource,taskId,ttlMs:scope.maxMs,
    ...artifact,missing:Array.from({length:count},(_,i)=>i)},grant);
  if (receipt?.action !== action) return denied;
  const dir = firmware ? join(home,"artifacts",grant.id,"build-"+id) : join(home,"artifacts",grant.id);
  const part = join(dir,String(index));
  mkdirSync(dir,{recursive:true,mode:0o700});
  if (existsSync(part)) {
    if (!readFileSync(part).equals(bytes)) return conflict;
  } else {
    if (receipt.state !== "receiving") return conflict;
    const temp = join(dir,randomUUID());
    writeFileSync(temp,bytes,{mode:0o600,flag:"wx"});
    renameSync(temp,part);
  }
  if (receipt.state === "receiving") {
    receipt.missing = receipt.missing.filter(n=>n!==index);
    if (!receipt.missing.length) {
      const hash = createHash("sha256");
      let length = 0;
      const parts:Buffer[]=[];
      for (let n=0;n<count;n++) {
        const chunk = readFileSync(join(dir,String(n)));
        hash.update(chunk);
        if (firmware) parts.push(chunk);
        length += chunk.length;
      }
      receipt.state = length === receipt.bytes && hash.digest("hex") === receipt.digest
        && (!firmware || verifiedImages(firmware.manifest,Buffer.concat(parts))) ? "succeeded" : "failed";
    }
    ledger.save(receipt);
  }
  return {status:200,body:receipt};
}
