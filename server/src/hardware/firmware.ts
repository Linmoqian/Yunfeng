// 独立核对固件清单、地址范围、分件摘要与授权的构建来源。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import type { Delegation } from "./delegations.js";

type Image = { name:string;address:number;bytes:number;digest:string };
export type Firmware = {
  version:1;board:string;project:string;taskId:string;id:string;recipeDigest:string;
  revision:string;changes:string;marker:string;toolDigest:string;files:Image[];
};
const digest=(v:unknown):v is string=>typeof v==="string" && /^[a-f0-9]{64}$/.test(v);
const record=(v:unknown):v is Record<string,unknown>=>!!v && typeof v==="object" && !Array.isArray(v);

export function firmwareManifest(grant:Delegation,data:Record<string,unknown>) {
  const value=data.manifest;
  const {scope}=grant;
  if (!record(value) || Object.keys(value).length!==11 || scope.action!=="firmware.receive"
    || !scope.firmware || value.board!==scope.firmware.board || value.recipeDigest!==scope.firmware.recipeDigest
    || value.taskId!==grant.taskId || value.project!==scope.project || value.id!==data.id
    || typeof value.id!=="string" || !/^[a-zA-Z0-9_-]{1,96}$/.test(value.id)
    || value.version!==1 || typeof value.marker!=="string" || !/^[\x20-\x7e]{1,224}$/.test(value.marker)
    || !value.marker.includes(value.id) || typeof value.revision!=="string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value.revision)
    || !digest(value.changes) || !digest(value.toolDigest) || !digest(data.digest) || !Array.isArray(value.files)) return;
  const stm=value.board==="STM32F407";
  if (stm ? value.files.length!==1 : value.files.length<3 || value.files.length>8) return;
  const files:Image[]=[];
  let next=stm?0x08000000:0;
  const limit=next+(stm?0x100000:0x1000000);
  let bytes=0;
  for (const file of value.files) {
    if (!record(file) || Object.keys(file).length!==4 || typeof file.name!=="string"
      || !/^[a-zA-Z0-9_-]{1,80}\.bin$/.test(file.name) || files.some(item=>item.name.toLowerCase()===String(file.name).toLowerCase())
      || !digest(file.digest) || typeof file.bytes!=="number" || !Number.isSafeInteger(file.bytes) || file.bytes<1
      || typeof file.address!=="number" || !Number.isSafeInteger(file.address)
      || file.address<next || file.address+file.bytes>limit) return;
    files.push({name:file.name,address:file.address,bytes:file.bytes,digest:file.digest});
    bytes+=file.bytes;
    next=file.address+file.bytes;
  }
  const manifest:Firmware={version:1,id:value.id,taskId:grant.taskId,project:scope.project,board:value.board,
    recipeDigest:value.recipeDigest,revision:value.revision,changes:value.changes,toolDigest:value.toolDigest,marker:value.marker,files};
  return {bytes,digest:data.digest,manifest};
}

export function verifiedImages(manifest:Firmware,data:Buffer) {
  let offset=0;
  for (const image of manifest.files) {
    const bytes=data.subarray(offset,offset+image.bytes);
    if (bytes.length!==image.bytes || createHash("sha256").update(bytes).digest("hex")!==image.digest) return false;
    offset+=image.bytes;
  }
  return offset===data.length;
}
