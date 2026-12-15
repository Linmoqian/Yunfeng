// 从冻结样例验证跨任务恢复、标记以及植物记录的逐残基坐标往返。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BioWorkspace } from "../src/research/bio/workspace.js"
import { fromProtein, project } from "../src/research/bio/map.js"
import { confidence, type Entry } from "../src/research/bio/records.js"

const read = (file:string) => readFileSync(new URL("../../app/desktop/public/bio/"+file,import.meta.url),"utf8")
const samples:Entry[] = JSON.parse(read("samples.json"))

test("五物种逐个切换、标记、重开并撤销，未激活对象保持原样",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"bio-accept-"))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const open=()=>new BioWorkspace(dir,async()=>{})
  assert.equal(new Set(samples.map(row=>row.species)).size,5)
  const items=samples.map(row=>({...row,selection:[0,6]}))
  let revision=0
  for(const item of items){
    const target=item.target
    const saved=await open().call({action:"save",revision,items,active:target})
    const marked=await open().call({action:"add_marker",label:"观察",target,revision:saved.revision,operationId:target})
    const restored=await open().call({action:"get_workspace"})
    assert.deepEqual(restored,marked)
    assert.equal(restored.active,target)
    assert.equal(restored.items.find(row=>row.target===target)?.tracks.at(-1)?.rows[0].end,6)
    const undone=await open().call({action:"undo_operation",target,revision:marked.revision,operationId:"undo-"+target})
    assert.deepEqual(undone.items,items)
    revision=undone.revision
  }
})

for(const [id,assembly] of [["A6BM07","Glycine_max_v2.1"],["Q9SXZ2","TAIR10"]]){
  test(id+" 逐残基往返并核对预测文件与置信度",()=>{
    const item=samples.find(s=>s.id===id)
    assert.ok(item?.genome && item.structure?.predicted)
    const g=item.genome
    assert.equal(g.assembly,assembly)
    const pdb=read(id+".pdb")
    assert.equal(createHash("sha256").update(pdb).digest("hex"),item.structure.checksum)
    assert.equal(confidence(pdb).length,item.sequence.length)
    for(let i=0;i<item.sequence.length;i++){
      const ranges=fromProtein(g,[i,i+1])
      assert.equal(ranges.reduce((n,[a,b])=>n+b-a,0),3)
      for(const range of ranges){
        assert.deepEqual(project(g,range,assembly),[i,i+1])
        assert.equal(project(g,range,"other"),null)
      }
    }
  })
}
