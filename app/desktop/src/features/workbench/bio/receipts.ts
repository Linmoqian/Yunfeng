// 生物工作台 · 按交互对象身份收集组件完成信号，超时和抢占均不得报成功
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import {useEffect,useRef} from "react"
import type {Answer,Receipt,ViewName} from "../../../../../../server/src/research/bio/answers"

export type Confirm=(view:ViewName,key:object,accepted?:boolean)=>void
export function useReceipts(){
 const pending=useRef<{key:object;receive:Confirm;stop:()=>void}|null>(null)
 function waitForViews(record:Answer,key:object){
   pending.current?.stop()
   return new Promise<Receipt>(resolve=>{
     const views:ViewName[]=[]
     const timer=setTimeout(()=>finish("failed"),10000)
     function finish(status:Receipt["status"]){
       clearTimeout(timer)
       pending.current=null
       resolve({status,views:[...views]})
     }
     pending.current={key,stop:()=>finish("yielded"),receive:(view,identity,accepted=true)=>{
       if(identity!==key||!record.expected.includes(view)||views.includes(view))return
       if(!accepted)return finish("failed")
       requestAnimationFrame(()=>requestAnimationFrame(()=>{
         if(pending.current?.key!==key||document.hidden||views.includes(view))return
         views.push(view)
         if(views.length===record.expected.length)finish("applied")
       }))
     }}
   })
 }
 const interrupt=()=>pending.current?.stop()
 useEffect(()=>()=>interrupt(),[])
 const confirm:Confirm=(...args)=>pending.current?.receive(...args)
 return {waitForViews,confirm,interrupt}
}
