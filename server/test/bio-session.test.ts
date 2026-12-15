// 生物工作台 · 任务恢复与传输边界
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import test from "node:test"
import assert from "node:assert/strict"
import {mkdtempSync,rmSync} from "node:fs"
import {join} from "node:path"
import {tmpdir} from "node:os"
import {BioWorkspace} from "../src/research/bio/workspace.js"

function fixture(t:test.TestContext){
 const dir=mkdtempSync(join(tmpdir(),"bio-state-"))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 return ()=>new BioWorkspace(dir,async()=>{})
}
const item={target:"sample.1",id:"sample",name:"sample",sequence:"ACGT",kind:"DNA",source:{label:"local",retrieved:"today"},tracks:[],selection:[1,3]}
const save={action:"save",revision:0,active:item.target,items:[item]}
test("重开仍能引用提问时的位置，重复回执无副作用，任务间不共享",async t=>{
 const open=fixture(t),ws=open()
 await ws.call(save)
 const result=await ws.ask({question:"解释",revision:1},"test",async()=>({answer:"回答",command:{action:"highlight_location",start:2,end:3}}))
 const ack={action:"receipt",id:result.record.id,target:item.target,revision:1,status:"applied",views:["sequence"]}
 await assert.rejects(fixture(t)().call(ack))
 await ws.call(ack)
 await ws.call(ack)
 await ws.call({...save,revision:1,items:[{...item,selection:[0,1]}]})
 const [row]=open().history()
 assert.deepEqual([row.question,row.answer,row.range,row.receipt.status],["解释","回答",[1,3],"applied"])
 assert.equal(JSON.stringify(row).includes("ACGT"),false)
 assert.deepEqual(fixture(t)().history(),[])
})

import {createHash} from "node:crypto"
test("跨块读写校验摘要，缓存命中不重传，不接受越界或跨任务访问",async t=>{
 const ws=fixture(t)(),other=fixture(t)()
 const sequence="ACGT".repeat(250000),bytes=Buffer.from(sequence)
 const bioBlob=createHash("sha256").update(bytes).digest("hex")
 const request={bioBlob,size:bytes.length}
 const upload={...request,action:"put_chunk",offset:0,data:bytes.subarray(0,65536).toString("base64")}
 assert.throws(()=>ws.chunk({...upload,offset:10}))
 assert.throws(()=>ws.chunk({...upload,bioBlob:"../x"}))
 for(let i=0;i<bytes.length;i+=65536)ws.chunk({...upload,offset:i,data:bytes.subarray(i,i+65536).toString("base64")})
 assert.equal(ws.chunk(upload).complete,true)
 const read={...request,action:"read_chunk",offset:65536}
 assert.throws(()=>other.chunk(read))
 assert.equal(ws.chunk(read).data,bytes.subarray(65536,131072).toString("base64"))
 await ws.call({...save,items:[{...item,sequence:{bioBlob}}],compact:true})
 assert.deepEqual(ws.manifest().items[0].sequence,{bioBlob})
 assert.equal((await ws.call({action:"get_workspace"})).items[0].sequence,sequence)
})

import {nucleotides} from "../src/research/bio/map.js"
test("百万碱基仅生成指定的80位窗口，反向剪接不重复",()=>{
 const g={strand:-1,assembly:"v",start:0,length:2,cds:[0,9],exons:[[0,3],[6,9]],dna:"AACCCCTTG"+"A".repeat(999991)}
 assert.deepEqual(nucleotides(g,"RNA",2,3).map(x=>x.pos),[6,2,1])
 assert.equal(nucleotides(g,"DNA",999920,80).length,80)
})
test("未收齐可见组件回执不能宣称已完成",async t=>{
 const ws=fixture(t)()
 await ws.call({...save,items:[{...item,structure:{data:"pdb"}}]})
 const {record}=await ws.ask({question:"聚焦",revision:1},"test",async()=>({answer:"",command:{action:"focus_location"}}))
 await assert.rejects(ws.call({action:"receipt",target:item.target,revision:1,status:"applied",id:record.id,views:["sequence"]}))
 assert.equal(ws.history()[0].receipt.status,"pending")
})

test("拒绝伪造的数组状态和重复视图",async t=>{
 const ws=fixture(t)()
 await ws.call(save)
 const {record}=await ws.ask({question:"高亮",revision:1},"test",async()=>({answer:"回答",command:{action:"highlight_location",start:2,end:3}}))
 const ack={action:"receipt",target:item.target,revision:1,id:record.id}
 await assert.rejects(ws.call({...ack,status:["applied"],views:["sequence"]}))
 await assert.rejects(ws.call({...ack,status:"applied",views:["sequence","sequence"]}))
})

test("问答不能冒充插件发布轨道",async t=>{
 const ws=fixture(t)()
 await ws.call(save)
 await assert.rejects(ws.ask({question:"查看",revision:1},"test",async()=>({answer:"说明",command:{action:"register_track"}})),/问答操作/)
 assert.deepEqual(ws.history(),[])
})
