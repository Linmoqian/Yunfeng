/** bio · 科研工作台 · 公开导入接口的坐标和溯源
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import test from "node:test"
import assert from "node:assert/strict"
import { fasta } from "../src/research/bio/data.js"
test("同一 FASTA 内不同记录独立保留来源与字母表",()=>{
  const rows=fasta(">a\nACGT\n>b\nUGCA","植物.fa")
  assert.deepEqual(rows.map(x=>[x.name,x.kind,x.sequence,x.source.label]),[["a","DNA","ACGT","植物.fa"],["b","RNA","UGCA","植物.fa"]])
  assert.throws(()=>fasta(">broken\n12","bad.fa"))
})
import { project, fromProtein } from "../src/research/bio/map.js"
test("负链跨外显子的密码子分段往返，组装变动和非编码区不产生错误映射",()=>{
 const tx={assembly:"v1",strand:-1,exons:[[10,15],[30,34]],cds:[11,33],length:2}
 assert.deepEqual(fromProtein(tx,[0,2]),[[30,33],[12,15]])
 assert.deepEqual(project(tx,[12,15],"v1"),[1,2])
 assert.equal(project(tx,[30,31],"v2"),null)
 assert.equal(project(tx,[16,20],"v1"),null)
})
import {AnnotationTrackProvider, intervals} from "../src/research/bio/tracks.js"
test("第三方轨道按目标和版本注册，BED 与 GFF3 对齐且可卸载",()=>{
 const provider=new AnnotationTrackProvider("chrA",50)
 const a=intervals("chrA\t4\t10\ta","a.bed","chrA")
 const b=intervals("chrA\tsrc\tgene\t5\t10\t.\t+\t.\tID=a","a.gff3","chrA")
 assert.equal(a.rows[0].start,4)
 assert.equal(b.rows[0].start,4)
 const off=provider.register(a)
 assert.equal(provider.read(9,10).length,1)
 assert.equal(provider.read(10,12).length,0)
 assert.throws(()=>provider.register({...b,target:"chrB"}))
 assert.throws(()=>provider.register({...b,source:""}))
 assert.throws(()=>provider.register({...b,rows:[{start:1,end:51}]}))
 off()
 assert.equal(provider.read(9,10).length,0)
})
import {confidence, uniprot} from "../src/research/bio/records.js"
test("区分预测置信度和实验温度因子，五物种样例有可核验来源",async()=>{
 const {readFileSync}=await import("node:fs")
 const read=(id:string)=>readFileSync("../app/desktop/public/bio/"+id,"utf8")
 const records=JSON.parse(read("samples.json"))
 assert.deepEqual(records.map((x:any)=>x.id),["A6BM07","Q9SXZ2","P0C512","P69905","P01942"])
 assert.equal(records[0].target,"A6BM07.1")
 assert.equal(confidence(read("A6BM07.pdb")).length,474)
 assert.deepEqual(confidence(read("1WKP.pdb")),[])
 assert.equal(uniprot({primaryAccession:"X",genes:[],sequence:{value:"AC",version:2},organism:{scientificName:"test"}}).target,"X.2")
})
import { BioWorkspace } from "../src/research/bio/workspace.js"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
test("组件读取跨重启且隔离任务，拒绝过期更新并只通知摘要",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"bio-")), notices:unknown[]=[]
 const open=(id:string)=>new BioWorkspace(join(dir,id),async x=>{notices.push(x)})
 const a=open("a"), item={...fasta(">x\nACGT","local.fa")[0],target:"x",id:"x",species:"",tracks:[],genes:[],pdb:[]}
 await a.call({action:"save",revision:0,items:[item],active:"x"})
 assert.equal((await open("a").call({action:"get_workspace"})).items[0].sequence,"ACGT")
 assert.equal((await open("b").call({action:"get_workspace"})).items.length,0)
 await assert.rejects(a.call({action:"save",revision:0,items:[],active:""}))
 assert.deepEqual(notices,[{revision:1}])
})
test("私有选区的授权按服务商和内容绑定，撤销后不能继续发送",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"bio-"))
 const open=()=>new BioWorkspace(dir,async()=>{})
 const a=open(),item={...fasta(">x\nACGT","local.fa")[0],target:"x",id:"x",species:"",tracks:[],genes:[],pdb:[],selection:[0,2]}
 await a.call({action:"save",revision:0,items:[item],active:"x"})
 const ask={action:"inspect_selection",revision:1,fields:["sequence"]}
 assert.equal(a.inspect(ask,"abc").allowed,false)
 await a.call({...ask,action:"grant"},"abc")
 assert.equal(open().inspect({...ask,revision:2},"abc").allowed,true)
 assert.equal(a.inspect({...ask,revision:2},"xyz").allowed,false)
 await a.call({action:"revoke",revision:2},"abc")
 assert.equal(a.inspect({...ask,revision:3},"abc").allowed,false)
})
import {executeView} from "../src/research/bio/commands.js"
test("Agent 让权且临时聚焦不改选区，持久标记可撤销",()=>{
 const entry={...fasta(">x\nACGT","local.fa")[0],target:"x",id:"x",species:"",tracks:[],genes:[],pdb:[],selection:[0,2] as [number,number]}
 const command={action:"focus_location",start:3,end:4}
 assert.throws(()=>executeView(entry,command,true))
 const focused=executeView(entry,command,false)
 assert.deepEqual(focused.focus,[2,4])
 assert.deepEqual(focused.entry.selection,[0,2])
 const marked=executeView(entry,{action:"add_marker",label:"观察"},false)
 assert.equal(marked.entry.tracks.length,1)
 assert.equal(executeView(marked.entry,{action:"undo_operation"},false).entry.tracks.length,0)
})
import {residuePosition} from "../src/research/bio/map.js"
test("SIFTS 依据 label 链和标准位置定位，未覆盖及多义残基不猜测",()=>{
 const m={struct_asym_id:"X",chain_id:"A",unp_start:22,unp_end:35,start:{residue_number:4},end:{residue_number:17}}
 assert.equal(residuePosition([m],"X",4),21)
 assert.equal(residuePosition([m],"A",4),null)
 assert.equal(residuePosition([m],"X",18),null)
 assert.equal(residuePosition([m,{...m,unp_start:23,unp_end:36}],"X",4),null)
})
import {matchTranscript} from "../src/research/bio/records.js"
test("同一基因的另一转录本不能仅因基因相同而联动",()=>{
 const tx={id:"t.1",strand:1,Exon:[{start:4,end:10}],Translation:{length:2,start:4,end:9}}
 assert.throws(()=>matchTranscript(tx,"MA","MF"))
 assert.deepEqual(matchTranscript(tx,"MA","MA").cds,[3,9])
})
test("带版本的组件操作只对当前目标生效，相同操作重试不重复标记",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"bio-")),ws=new BioWorkspace(dir,async()=>{})
 const item={...fasta(">x\nACGT","x.fa")[0],target:"x",id:"x",species:"",tracks:[],genes:[],pdb:[],selection:[0,1]}
 await ws.call({action:"save",revision:0,items:[item],active:"x"})
 const command={action:"add_marker",revision:1,operationId:"abc",target:"x",label:"核对"}
 await assert.rejects(ws.call({...command,target:"y"}))
 await ws.call(command)
 const retried=await ws.call(command)
 assert.equal(retried.items[0].tracks.length,1)
 assert.equal(retried.revision,2)
})
