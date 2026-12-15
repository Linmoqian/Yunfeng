// 把设备所有者指定的工具、板型、地址和通道绑定到同一程序实例。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { Program } from "./delegations.js";
import { bindings } from "./operations.js";

const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
const file=(home:string,program:Program,resource:string)=>
  join(home,"bindings",hash(program.memberId),"profile-"+resource+".json");

type Config={board:string;capacity:number;uid:string;serial?:string;addresses:number[];
  interface:string;uart:string;baud:number;tool:string};

function valid(p:Config) {
  if (!p || typeof p!=="object" || typeof p.tool!=="string" || !isAbsolute(p.tool)
    || !/\.exe$/i.test(p.tool) || typeof p.uid!=="string"
    || !Number.isInteger(p.baud) || p.baud<300 || p.baud>4000000
    || !Array.isArray(p.addresses) || !Number.isInteger(p.capacity)) return false;
  if (p.board==="STM32F407") return Object.keys(p).length===9 && [524288,1048576].includes(p.capacity)
    && /^[a-f0-9]{24}$/i.test(p.uid) && typeof p.serial==="string" && /^[a-f0-9]{8,64}$/i.test(p.serial)
    && p.addresses.length===1 && p.addresses[0]===0x08000000;
  return p.board==="ESP32-S3" && Object.keys(p).length===8 && !("serial" in p)
    && /^(?:[a-f0-9]{2}:){5}[a-f0-9]{2}$/i.test(p.uid) && p.interface===p.uart
    && [1,2,4,8,16].includes(p.capacity/1048576) && p.addresses.length>=3 && p.addresses.length<=8
    && p.addresses[0]===0 && p.addresses.every((v,i)=>Number.isInteger(v) && v%4096===0
      && v<p.capacity && (!i || v>p.addresses[i-1]!));
}

function physical(home:string,program:Program,resource:string,p:Config) {
  const rows=bindings(home,program.memberId);
  const board=rows.find(r=>r.board && r.resource===resource);
  const port=rows.find(r=>r.uart && r.resource===p.uart);
  const probe=p.board==="STM32F407" ? rows.find(r=>r.probe && r.resource===p.interface) : port;
  if (!board || !probe || !port) throw Error("MISSING_BINDING");
  return {board:board.physical,port:port.physical,probe:probe.physical};
}

export async function registerProfile(home:string,program:Program,data:Record<string,unknown>) {
  const {resource}=data;
  const config=data.profile as Config;
  if (typeof resource!=="string" || !valid(config) || Object.keys(data).length!==2) return;
  const keys=physical(home,program,resource,config);
  config.tool=await realpath(config.tool);
  const digest=createHash("sha256");
  for await(const chunk of createReadStream(config.tool)) digest.update(chunk);
  const row={ownerId:program.ownerId,config,keys,toolDigest:digest.digest("hex")};
  await writeFile(file(home,program,resource),JSON.stringify(row),{flag:"wx",mode:0o600});
  return {resource,board:config.board};
}

export function profileFor(home:string,program:Program,resource:string) {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(resource)) return;
  const raw=readFileSync(file(home,program,resource),"utf8");
  const row=JSON.parse(raw) as {ownerId:string;config:Config;toolDigest:string;keys:ReturnType<typeof physical>};
  if (row.ownerId!==program.ownerId || !valid(row.config)
    || JSON.stringify(row.keys)!==JSON.stringify(physical(home,program,resource,row.config))) return;
  return {...row,digest:hash(raw)};
}
