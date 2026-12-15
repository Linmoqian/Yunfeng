// 生物工作台 · 问答与视图回执独立于研究任务的目标和版本
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import {randomUUID,createHash} from "node:crypto"
import {existsSync,readFileSync,writeFileSync,renameSync,mkdirSync} from "node:fs"
import {join} from "node:path"
import type {Entry} from "./records.js"
import {requiredViews,type Answer} from "./answers.js"
export class Journal{
 constructor(private dir:string){}
 private get path(){return join(this.dir,"answers.json")}
 read():Answer[]{return existsSync(this.path)?JSON.parse(readFileSync(this.path,"utf8")):[]}
 private save(rows:Answer[]){
   mkdirSync(this.dir,{recursive:true})
   writeFileSync(this.path+".tmp",JSON.stringify(rows.slice(-100)))
   renameSync(this.path+".tmp",this.path)
 }
 append(item:Entry,reply:unknown,context:Pick<Answer,"provider"|"revision"|"question"|"evidence">){
   if(!reply||typeof reply!=="object"||!("answer" in reply)||typeof reply.answer!=="string"||!item.selection)throw Error("缺少选区解释")
   const command="command" in reply?reply.command:undefined
   const action=command&&typeof command==="object"&&"action" in command?command.action:undefined
   if(command!=null&&(typeof action!=="string"||
     !["focus_location","highlight_location","add_marker","undo_operation","set_track_visibility"].includes(action))){
     throw Error("不支持的问答操作")
   }
   const record:Answer={...context,id:randomUUID(),time:new Date().toISOString(),target:item.target,
     digest:createHash("sha256").update(item.sequence).digest("hex"),source:item.source,range:item.selection,
     action:typeof action==="string"?action:undefined,answer:reply.answer,
     expected:typeof action==="string"?requiredViews(item,action):[],receipt:{status:action?"pending":"none",views:[]}}
   this.save([...this.read(),record])
   return {record,reply,target:item.target,revision:record.revision}
 }
 confirm(input:Record<string,unknown>,revision:number,active:string){
   const rows=this.read(),row=rows.find(r=>r.id===input.id)
   const {status,views}=input
   if(!row?.action||row.target!==input.target||!Array.isArray(views)||!views.every(v=>row.expected.includes(v))
     ||new Set(views).size!==views.length
     ||(status!=="applied"&&status!=="failed"&&status!=="yielded"))throw Error("回执无效")
   if(row.receipt.status!=="pending"){
     if(row.receipt.status===status&&JSON.stringify(views)===JSON.stringify(row.receipt.views))return
     throw Error("操作已结束")
   }
   if(status==="applied"&&(revision!==input.revision||active!==row.target||!row.expected.every(v=>views.includes(v))
     ||revision!==row.revision+(row.expected.includes("layers")?1:0)))throw Error("视图未确认或版本已过期")
   row.receipt={status,views}
   this.save(rows)
 }
}
