/** useWorkspace · 科研工作台 · 本地即时响应，按顺序提交快照，冲突时保留未保存观察
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useEffect,useRef,useState} from "react"
import type {Entry} from "./domain"
import {Transfer} from "./transfer"
type Snapshot={active:string;items:Entry[];revision:number}
export function useWorkspace(taskId:string){
 const transfer=useRef(new Transfer())
 const dirty=useRef(false)
 const [snapshot,set]=useState<Snapshot>({active:"",items:[],revision:0})
 const [status,statusText]=useState("载入中")
 const [error,fail]=useState("")
 const ref=useRef(snapshot),queue=useRef(Promise.resolve()),revision=useRef(0)
 const call=async(action:string,body:Record<string,unknown>={})=>{
   const r=await fetch("/api/tasks/"+encodeURIComponent(taskId)+"/components/bio",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,revision:revision.current,...body})})
   if(!r.ok)throw Error((await r.json()).error||"任务不可用")
   return r.json()
 }
 useEffect(()=>{
   let live=true
   queue.current=call("get_workspace",{compact:true}).then(s=>transfer.current.unpack(s,call)).then(s=>{
    if(!live)return
    revision.current=s.revision
    if(!ref.current.items.length){ref.current=s;set(s)}
    else if(s.items.length)throw Error("请重新打开工作台")
    statusText("已同步")
   }).catch(()=>{if(live)statusText("未连接 · 仅此窗口")})
   function sync(event:Event){
     const detail=(event as CustomEvent).detail
     if(detail?.taskId!==taskId||detail.revision<=revision.current)return
     queue.current=queue.current.then(async()=>{
       if(!live||dirty.current||detail.revision<=revision.current)return
       const manifest=await call("get_workspace",{compact:true})
       if(manifest.revision<=revision.current)return
       const next=await transfer.current.unpack(manifest,call)
       if(!live||dirty.current||next.revision<=revision.current)return
       revision.current=next.revision
       ref.current=next
       set(next)
       statusText("已同步")
     }).catch(()=>statusText("同步失败 · 请重开核对"))
   }
   window.addEventListener("yunfeng:bio",sync)
   return ()=>{live=false;window.removeEventListener("yunfeng:bio",sync)}
 },[taskId])
 function change(rows:Entry[],active:string){
   dirty.current=true
   const next={items:rows,active,revision:ref.current.revision+1}
   ref.current=next;set(next);statusText("保存中")
   queue.current=queue.current.then(async()=>{
    if(next!==ref.current)return
    const items=await transfer.current.pack(rows,call)
    if(next!==ref.current)return
    const s=await call("save",{items,active,compact:true})
    revision.current=s.revision
    if(next===ref.current){dirty.current=false;statusText("已保存")}
   }).catch(()=>statusText("保存失败 · 请重开核对"))
 }
 function put(...entries:Entry[]){
   const items=[...ref.current.items]
   for(const e of entries){
    const i=items.findIndex(t=>t.target===e.target)
    if(i===-1)items.push(e)
    else items[i]=e
   }
   change(items,entries[0].target)
 }
 async function request(action:string,body:Record<string,unknown>={}){
   await queue.current
   if(dirty.current&&action!=="history"&&action!=="revoke"&&action!=="receipt")throw Error("工作空间尚未保存")
   const response=await call(action,body)
   if(action==="grant"||action==="revoke")revision.current=response.revision
   return response
 }
 async function run(f:()=>unknown){
   try{fail("");await f()}catch(e){fail(e instanceof Error?e.message:"操作失败")}
 }
 return {snapshot,put,run,request,ref,error,status,item:snapshot.items.find(t=>t.target===snapshot.active),
   flushed:async()=>{await queue.current;return revision.current}}
}
export type Session=ReturnType<typeof useWorkspace>
