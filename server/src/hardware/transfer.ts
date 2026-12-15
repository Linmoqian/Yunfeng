// 按委托编号隔离定向文件，完成前核对各分块和整件摘要。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Delegation, Program } from "./delegations.js";
import type { Receipt, StationLedger } from "./ledger.js";
import { bindings } from "./operations.js";

const denied = {status:403,body:{error:"DELEGATION_DENIED"}};
const conflict = {status:409,body:{error:"OPERATION_CONFLICT"}};
const block = 48 * 1024;

export function transfer(home:string, program:Program, ledger:StationLedger, grant:Delegation,
  existing:Receipt|undefined, method:"put"|"transfer-status", data:Record<string,unknown>) {
  const {scope,taskId} = grant;
  const {artifact,resource} = scope;
  const {id,index,content} = data;
  if (!artifact || scope.action !== "artifact.receive" || scope.project !== data.project || taskId !== data.taskId
    || resource !== data.resource || typeof id !== "string" || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,95}$/.test(id)
    || Object.keys(data).length !== (method === "put" ? 10 : 5)) return denied;
  if (existing && (existing.delegationId !== grant.id || existing.action !== "artifact.receive"
    || existing.bytes !== artifact.bytes || existing.digest !== artifact.digest)) return conflict;
  if (method === "transfer-status") return existing ? {status:200,body:existing} : denied;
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
  const receipt = existing ?? ledger.admit(program,{id,action:"artifact.receive",resource,taskId,ttlMs:scope.maxMs,
    ...artifact,missing:Array.from({length:count},(_,i)=>i)},grant);
  if (receipt?.action !== "artifact.receive") return denied;
  const dir = join(home,"artifacts",grant.id);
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
      for (let n=0;n<count;n++) {
        const chunk = readFileSync(join(dir,String(n)));
        hash.update(chunk);
        length += chunk.length;
      }
      receipt.state = length === receipt.bytes && hash.digest("hex") === receipt.digest ? "succeeded" : "failed";
    }
    ledger.save(receipt);
  }
  return {status:200,body:receipt};
}
