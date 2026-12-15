// 仅允许经独立授权的已收固件进入隔离烧录进程。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Delegation,Program } from "./delegations.js";
import type { HardwareHost } from "./host.js";
import type { StationLedger,Receipt,Write } from "./ledger.js";
import { observeBoot } from "./boot.js";
import { handoff } from "./handoff.js";
import { profileFor } from "./profile.js";
import { verifiedImages, type Firmware } from "./firmware.js";

const denied={status:403,body:{error:"DELEGATION_DENIED"}};
const block=48*1024;
type Profile=NonNullable<ReturnType<typeof profileFor>>;

function readBuild(home:string,program:Program,ledger:StationLedger,grant:Delegation,id:string,profile:Profile) {
  const {scope}=grant;
  const upload=ledger.get(program,id);
  if (upload?.action!=="firmware.receive" || !upload.manifest || upload.state!=="succeeded"
    || upload.taskId!==grant.taskId || upload.resource!==scope.resource || upload.project!==scope.project
    || upload.callerNodeId!==scope.callerNodeId || upload.callerMemberId!==scope.callerMemberId
    || !upload.delegationId) return;
  const source=ledger.delegation(program,upload.delegationId)?.scope;
  const manifest=upload.manifest;
  if (source?.trust!==scope.trust || source.ownerId!==scope.ownerId || source.physical!==scope.physical
    || manifest.board!==profile.config.board || manifest.recipeDigest!==scope.firmware?.recipeDigest
    || JSON.stringify(manifest.files.map(f=>f.address))!==JSON.stringify(profile.config.addresses)
    || manifest.files.some(f=>f.address+f.bytes>profile.config.addresses[0]!+profile.config.capacity)) return;
  const dir=join(home,"artifacts",upload.delegationId,"build-"+id);
  const parts=Array.from({length:Math.ceil(upload.bytes/block)},(_,i)=>readFileSync(join(dir,String(i))));
  const bytes=Buffer.concat(parts);
  if (createHash("sha256").update(bytes).digest("hex")!==upload.digest || !verifiedImages(manifest,bytes)) return;
  return {manifest,bytes,digest:upload.digest};
}

async function programBoard(home:string,profile:Profile,hardware:HardwareHost,ledger:StationLedger,
  receipt:Receipt & Write,manifest:Firmware,bytes:Buffer,trust:()=>Promise<string|undefined>) {
  const cwd=await mkdtemp(join(home,"write-"));
  try {
    let offset=0;
    for(const [i,file] of manifest.files.entries()) {
      await writeFile(join(cwd,"image-"+i+".bin"),bytes.subarray(offset,offset+file.bytes),{flag:"wx",mode:0o600});
      offset+=file.bytes;
    }
    const {board,uid,serial,capacity,tool}=profile.config;
    const resume=await handoff(home,ledger,hardware,receipt,profile.config.uart,profile.keys.port,trust);
    try {
      const current=await trust();
      const grant=ledger.delegation(receipt,receipt.delegationId!);
      const allowed=()=>Date.now()>=receipt.createdAt && Date.now()<receipt.expiresAt
        && ledger.delegation(receipt,receipt.delegationId!)?.revokedAt===null;
      if (!grant || grant.scope.trust!==current || !allowed()) {
        receipt.state="cancelled";
        receipt.reason="DELEGATION_DENIED";
        return;
      }
      const result=await hardware.program(cwd,{tool,toolDigest:profile.toolDigest,locks:[...new Set(Object.values(profile.keys))],
        profile:{board,uid,serial:serial??profile.keys.port,capacity,
          files:manifest.files.map(({address,digest,bytes})=>({address,digest,bytes}))}});
      Object.assign(receipt,result);
      if (result.state==="succeeded") {
        const unavailable={state:"unverified" as const,resource:profile.config.uart,at:Date.now()};
        receipt.boot=await trust().catch(()=>undefined)===current
          ? await observeBoot(home,hardware,receipt,profile.config,profile.keys.port,manifest.marker,manifest.id,allowed)
            .catch(()=>({...unavailable,reason:"CAPTURE_UNAVAILABLE"}))
          : {...unavailable,reason:"AUTHORITY_LOST"};
      }
    } finally {
      if (resume) await resume().catch(()=>undefined);
      if (receipt.state!=="dispatching") ledger.save(receipt);
    }
  } finally { await rm(cwd,{recursive:true,force:true}).catch(()=>undefined); }
}

/** 收件回执和写入回执分别保留，重复请求仅查原操作。 */
export function flash(home:string,program:Program,ledger:StationLedger,hardware:HardwareHost,grant:Delegation,
  data:Record<string,unknown>,trust:()=>Promise<string|undefined>) {
  const {scope,taskId}=grant;
  const {id,buildId}=data;
  if (scope.action!=="firmware.flash" || data.taskId!==taskId || data.resource!==scope.resource || data.project!==scope.project
    || Object.keys(data).length!==6 || typeof id!=="string" || !/^[a-zA-Z0-9_-]{1,96}$/.test(id)
    || typeof buildId!=="string" || !/^[a-zA-Z0-9_-]{1,96}$/.test(buildId)) return denied;
  const old=ledger.get(program,id);
  if (old) return old.action==="firmware.flash" && old.delegationId===grant.id && old.buildId===buildId
    ? {status:200,body:old} : {status:409,body:{error:"OPERATION_CONFLICT"}};
  try {
    if (grant.revokedAt!==null || grant.remaining<1 || grant.expiresAt<=Date.now()) return denied;
    const profile=profileFor(home,program,scope.resource);
    if (!profile || profile.digest!==scope.firmware?.profileDigest || profile.keys.board!==scope.physical) return denied;
    const source=readBuild(home,program,ledger,grant,buildId,profile);
    if (!source) return denied;
    const receipt=ledger.admit(program,{action:"firmware.flash",id,taskId,resource:scope.resource,ttlMs:scope.maxMs,
      buildId,digest:source.digest,stage:"prepare",board:profile.config.board},grant);
    if (receipt?.action!=="firmware.flash") return denied;
    void programBoard(home,profile,hardware,ledger,receipt,source.manifest,source.bytes,trust)
      .catch(()=>ledger.save({...receipt,state:"unknown",reason:"PROGRAM_UNKNOWN"})).catch(()=>undefined);
    return {status:200,body:receipt};
  } catch { return denied; }
}
