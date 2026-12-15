/** workspace · 科研工作台 · 任务隔离的生物组件快照，SSE 仅发布单调版本
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createHash } from "node:crypto"
import {executeView} from "./commands.js"
import {Journal} from "./journal.js"
import {chunk} from "./chunks.js"
import type { Entry } from "./records.js"
import { AnnotationTrackProvider } from "./tracks.js"
type State={last?:string;grants?:string[];revision:number;active:string;items:Entry[]}
const hash=(s:string)=>createHash("sha256").update(s).digest("hex")
export class BioWorkspace {
 private file:string
 constructor(private dir:string,private notify:(summary:{revision:number})=>Promise<unknown>){
   this.file=join(dir,"workspace.json")
 }
 chunk(input:Record<string,unknown>){return chunk(this.dir,input)}
 manifest(){return existsSync(this.file)?JSON.parse(readFileSync(this.file,"utf8")):{revision:0,active:"",items:[]}}
 private read():State{
   return this.expand(existsSync(this.file)?readFileSync(this.file,"utf8"):'{"revision":0,"active":"","items":[]}')
 }
 private expand(text:string){
   return JSON.parse(text,(_,v)=>{
     if(typeof v?.bioBlob!=="string"||!/^[a-f0-9]{64}$/.test(v.bioBlob))return v
     const data=readFileSync(join(this.dir,v.bioBlob),"utf8")
     if(hash(data)!==v.bioBlob)throw Error("缓存失效，请重新导入")
     return data
   })
 }
 private async save(state:State){
   mkdirSync(this.dir,{recursive:true})
   const text=JSON.stringify(state,(_,v)=>{
     if(typeof v!=="string"||v.length<8192)return v
     const bioBlob=hash(v),file=join(this.dir,bioBlob)
     if(!existsSync(file))writeFileSync(file,v)
     return {bioBlob}
   })
   writeFileSync(this.file+".tmp",text)
   renameSync(this.file+".tmp",this.file)
   await this.notify({revision:state.revision})
   return state
 }
 inspect(input:Record<string,unknown>,provider:string){
   const state=this.read(),item=state.items.find(i=>i.target===state.active)
   if(state.revision!==input.revision||!item?.selection)throw Error("请重新选择区间")
   const [start,end]=item.selection
   const fields=Array.isArray(input.fields)?input.fields:[]
   const keys=["sequence","annotations"].filter(k=>fields.includes(k)).map(k=>
     hash(JSON.stringify([provider,item.target,hash(item.sequence),k,k==="annotations"?item.tracks:null])))
   const allowed=keys.every(k=>provider&&state.grants?.includes(k))
   const publicId=item.source.label==="UniProt"&&/^[A-Z0-9]{6,10}$/.test(item.id)?item.id:undefined
   const preview={publicId,kind:item.kind,start:start+1,end,
     sequence:fields.includes("sequence")?item.sequence.slice(start,end):undefined,
     annotations:fields.includes("annotations")?item.tracks.flatMap(t=>t.rows.filter(r=>r.start<end&&r.end>start)
       .map(r=>({label:r.label,value:r.value,source:t.source}))).slice(0,40):undefined}
   return {allowed,keys,preview,provider,target:item.target}
 }
 history(){return new Journal(this.dir).read()}
 async ask(input:Record<string,unknown>,provider:string,model:(context:unknown)=>Promise<unknown>){
   const {preview,allowed,target}=this.inspect(input,provider)
   if(!allowed)throw Error("需要当前任务的数据外发授权")
   const question=input.question
   if(typeof question!=="string"||!question.trim()||question.length>2000)throw Error("问题应为 1 至 2000 个字符")
   const state=this.read(),item=state.items.find(i=>i.target===target)!
   const reply=await model({question,selection:preview})
   return new Journal(this.dir).append(item,reply,{provider,question,revision:state.revision,evidence:preview})
 }
 async call(input:Record<string,unknown>,provider=""):Promise<State>{
   const state=this.read()
   if(input.action==="receipt"){
     new Journal(this.dir).confirm(input,state.revision,state.active)
     return state
   }
   if(input.action==="get_workspace")return state
   const op=typeof input.operationId==="string"&&input.operationId?hash(JSON.stringify(input)):undefined
   if(op&&op===state.last)return state
   if(input.revision!==state.revision)throw Error("工作台已更新，请重新载入")
   if(input.action==="revoke")return this.save({...state,grants:[],revision:state.revision+1})
   if(input.action==="grant"){
     if(!provider)throw Error("请先指定任务模型服务商")
     const {keys}=this.inspect(input,provider)
     return this.save({...state,grants:[...new Set([...(state.grants??[]),...keys])],revision:state.revision+1})
   }
   if(op&&["add_marker","undo_operation","set_track_visibility","register_track"].includes(String(input.action))){
     if(input.target!==state.active)throw Error("目标对象已切换")
     const items=state.items.map(i=>i.target===state.active?executeView(i,input,false).entry:i)
     return this.save({...state,last:op,items,revision:state.revision+1})
   }
   if(input.action!=="save"||!Array.isArray(input.items)||typeof input.active!=="string")throw Error("组件命令无效")
   const items:Entry[]=input.compact?this.expand(JSON.stringify(input.items)):input.items
   if(!items.some(i=>i.target===input.active)||new Set(items.map(i=>i.target)).size!==items.length)throw Error("对象无效")
   for(const item of items){
     if(typeof item.sequence!=="string"||typeof item.target!=="string"||!item.source?.label||!Array.isArray(item.tracks))throw Error("缺少对象来源")
     const provider=new AnnotationTrackProvider(item.target,item.sequence.length)
     for(const track of item.tracks)provider.register(track)
     const r=item.selection
     if(r&&(!r.every(Number.isSafeInteger)||r.length!==2||r[0]<0||r[0]>=r[1]||r[1]>item.sequence.length))throw Error("选区越界")
   }
   return this.save({...state,items,active:input.active,revision:state.revision+1})
 }
}
