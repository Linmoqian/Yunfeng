/** Tracks · 科研工作台 · Saguaro 在共享序列轴展示声明式注释
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useEffect,useRef} from "react"
import {RcsbFv,type RcsbFvDisplayTypes as Display} from "@rcsb/rcsb-saguaro/lib/RcsbFv"
import type {Entry,Range} from "./domain"
type Props={confirm:import("./receipts").Confirm;item:Entry;pick:(r:Range)=>void;hover:(r?:Range)=>void;focus?:Range}
export default function Tracks(props:Props){
 const host=useRef<HTMLDivElement>(null),board=useRef<RcsbFv|null>(null),latest=useRef(props)
 latest.current=props
 const {item}=props
 useEffect(()=>{
   // StrictMode 重挂载前先分离旧节点，Saguaro 的 React 根在当前提交完成后释放。
   const node=document.createElement("div")
   host.current!.appendChild(node)
   const fv=new RcsbFv({elementId:node,boardConfigData:{
    length:item.sequence.length,includeAxis:true,rowTitleWidth:105,trackWidth:Math.max(220,node.clientWidth-125),disableMenu:true,
    elementClickCallback:d=>{if(d)latest.current.pick([d.begin-1,d.end??d.begin])},
    elementEnterCallback:d=>{if(d)latest.current.hover([d.begin-1,d.end??d.begin])},
    elementLeaveCallback:()=>latest.current.hover()
   },rowConfigData:item.tracks.filter(t=>!t.hidden).map(t=>({
     trackId:t.name,rowTitle:t.name,displayType:(t.rows[0]?.value!=null?"line":"block") as Display,
     displayColor:t.color??"#298676",displayDomain:t.name==="pLDDT"?[0,100]:undefined,
     trackData:t.rows.map(r=>({begin:r.start+1,end:r.end,value:r.value,description:r.label}))
   }))})
   board.current=fv
   return ()=>{board.current=null;node.remove();queueMicrotask(()=>fv.unmount())}
 },[item.tracks,item.sequence.length])
 useEffect(()=>{
   const r=props.focus??item.selection
   const fv=board.current
   let live=true
   fv?.then(async()=>{
     if(!live||fv!==board.current)return
     await fv.setSelection({elements:r?{begin:r[0]+1,end:r[1]}:null,mode:"select"})
     if(live&&r)props.confirm("tracks",r)
   })
   return ()=>{live=false}
 },[item.selection,props.focus,item.tracks])
 return <div ref={host} style={{overflow:"auto"}}/>
}
