/** useWorkspace · 科研工作台 · 本地即时响应，按顺序提交快照，冲突时保留未保存观察
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useEffect,useRef,useState} from "react"
import type {Entry} from "./domain"
type Snapshot={active:string;items:Entry[];revision:number}
export function useWorkspace(taskId:string){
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
   queue.current=call("get_workspace").then(s=>{
    if(!live)return
    revision.current=s.revision
    if(!ref.current.items.length){ref.current=s;set(s)}
    else if(s.items.length)throw Error("请重新打开工作台")
    statusText("已同步")
   }).catch(()=>{if(live)statusText("未连接 · 仅此窗口")})
   return ()=>{live=false}
 },[taskId])
 function change(rows:Entry[],active:string){
   const next={items:rows,active,revision:ref.current.revision+1}
   ref.current=next;set(next);statusText("保存中")
   queue.current=queue.current.then(async()=>{
    if(next!==ref.current)return
    const s=await call("save",{items:rows,active})
    revision.current=s.revision
    if(next===ref.current)statusText("已保存")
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
   const response=await call(action,body)
   if(action==="grant"||action==="revoke")revision.current=response.revision
   return response
 }
 async function run(f:()=>unknown){
   try{fail("");await f()}catch(e){fail(e instanceof Error?e.message:"操作失败")}
 }
 return {snapshot,put,run,request,ref,error,status,item:snapshot.items.find(t=>t.target===snapshot.active)}
}
export type Session=ReturnType<typeof useWorkspace>
