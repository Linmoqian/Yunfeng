/** Ask · 科研工作台 · 固定提问时的位置。迟到的回答可以阅读，不会接管新的选区
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useState} from "react"
import {executeView,type Entry,type Range} from "./domain"
import type {Session} from "./useWorkspace"
import styles from "./Bio.module.css"
export function Ask({session,item,onGoal,focus,busy}:{session:Session;item:Entry;onGoal:(s:string)=>void;focus:(r?:Range)=>void;busy:()=>boolean}){
 const [q,type]=useState(""),[seq,sendSeq]=useState(false),[ann,sendAnn]=useState(false)
 const [answer,show]=useState<{text:string;r:Range;question:string;receipt:string}>()
 const [waiting,wait]=useState(false)
 async function ask(){
   if(!item.selection||!q.trim())throw Error("请先选择位置并输入问题")
   wait(true)
   try{
    const fields=[...(seq?["sequence"]:[]),...(ann?["annotations"]:[])]
    const data=await session.request("inspect_selection",{fields})
    if(!data.allowed){
      if(!confirm("授权此任务向 "+(data.provider||"未指定服务商")+" 发送此对象所选字段？范围内重启后有效。\n"+JSON.stringify(data.preview)))return
      if(session.ref.current!==session.snapshot)throw Error("选区已变化")
      await session.request("grant",{fields})
    }
    if(session.ref.current!==session.snapshot)throw Error("选区已变化")
    const {reply}=await session.request("ask",{fields,question:q})
    let receipt=""
    if(reply.command){
      try{
       const result=executeView(item,reply.command,busy()||session.ref.current!==session.snapshot)
       if(result.focus)focus(result.focus)
       else session.put(result.entry)
       receipt="视图已接收操作"
      }catch(e){receipt=(e as Error).message}
    }
    show({text:reply.answer,r:item.selection,question:q,receipt})
   }finally{wait(false)}
 }
 return <section>
 <b>选区问答</b> <small>独立于研究目标 · {item.selection?item.selection[0]+1+"–"+item.selection[1]:"先选择序列"}</small>
 <div className={styles.row}>
 <input aria-label="选区问题" style={{flex:1}} placeholder="这段区域有哪些证据？" value={q} onChange={e=>type(e.target.value)}/>
 <button disabled={waiting} onClick={()=>session.run(ask)}>{waiting?"等待回答":"提问"}</button>
 <button disabled={!q.trim()} onClick={()=>onGoal(item.name+" "+(item.selection?item.selection[0]+1+"–"+item.selection[1]:"")+" "+q)}>加入研究目标</button></div>
 <div className={styles.row}>
 <label><input type="checkbox" checked={seq} onChange={e=>sendSeq(e.target.checked)}/>发送选区序列</label>
 <label><input type="checkbox" checked={ann} onChange={e=>sendAnn(e.target.checked)}/>发送相关注释</label>
 <button onClick={()=>session.run(()=>session.request("revoke"))}>撤销任务授权</button></div>
 {answer&&<article><b>{answer.question}</b><p>{answer.text}</p><button onClick={()=>session.put({...item,selection:answer.r})}>{item.source.label} · {answer.r[0]+1}–{answer.r[1]}</button> {answer.receipt}</article>}
 </section>
}
