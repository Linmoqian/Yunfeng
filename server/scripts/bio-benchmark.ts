// 生物工作台 · 进程内性能基线，合成数据不发送到外部服务
// Created on 2026-12-16
// @author: https://github.com/Linmoqian
import {mkdtempSync,rmSync} from "node:fs"
import {join} from "node:path"
import {tmpdir} from "node:os"
import assert from "node:assert/strict"
import {BioWorkspace} from "../src/research/bio/workspace.js"
import {nucleotides} from "../src/research/bio/map.js"
import {Transfer} from "../../yunfeng/web/src/features/workbench/bio/transfer.js"

const dir=mkdtempSync(join(tmpdir(),"bio-bench-"))
try{
 const ws=new BioWorkspace(dir,async()=>{})
 const transfer=new Transfer()
 let writes=0,reads=0
 const call=async(action:string,body:Record<string,unknown>)=>{
   if(action==="read_chunk")reads++
   else writes++
   return ws.chunk({action,...body})
 }
 const dna="ACGT".repeat(250000)
 const genome={dna,start:0,length:1,assembly:"synthetic",strand:1,exons:[[0,dna.length]],cds:[0,3]}
 const time=performance.now()
 const manifest=await transfer.pack([{sequence:dna}],call)
 const writeMs=performance.now()-time
 const client=new Transfer()
 const start=performance.now()
 assert.equal((await client.unpack(manifest,call))[0].sequence,dna)
 const readMs=performance.now()-start
 const times:number[]=[],windows:number[]=[]
 for(let i=0;i<100;i++){
   const tick=performance.now()
   await client.unpack(manifest,call)
   times.push(performance.now()-tick)
   const now=performance.now()
   const bases=nucleotides(genome,"DNA",i*9973,80)
   windows.push(performance.now()-now)
   assert.equal(bases.length,80)
 }
 assert.equal(reads,16)
 const p95=(values:number[])=>values.sort((a,b)=>a-b)[94]
 console.log({writes,reads,writeMs,readMs,hotP95:p95(times),windowP95:p95(windows),
   manifestBytes:Buffer.byteLength(JSON.stringify(manifest)),maxRssKiB:process.resourceUsage().maxRSS})
}finally{rmSync(dir,{recursive:true,force:true})}
