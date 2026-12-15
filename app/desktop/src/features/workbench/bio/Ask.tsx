/** Ask · 科研工作台 · 固定提问时的位置。迟到的回答可以阅读，不会接管新的选区
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useState,useEffect} from "react"
import type {Answer,Receipt} from "../../../../../../server/src/research/bio/answers"
import {digest} from "./transfer"
import {executeView,type Entry,type Range} from "./domain"
import type {Session} from "./useWorkspace"
import styles from "./Bio.module.css"
export function Ask({session,item,onGoal,focus,interaction,waitForViews}:{waitForViews:(row:Answer,key:object)=>Promise<Receipt>;session:Session;item:Entry;onGoal:(s:string)=>void;focus:(r?:Range)=>void;interaction:()=>number}){
 const [q,type]=useState(""),[seq,sendSeq]=useState(false),[ann,sendAnn]=useState(false)
 const [history,update]=useState<Answer[]>([])
 useEffect(()=>{
   let live=true
   session.request("history").then(s=>{if(live)update(s.history??[])}).catch(()=>{})
   return ()=>{live=false}
 },[item.target])
 async function jump(row:Answer){
   if(await digest(item.sequence)!==row.digest||session.ref.current!==session.snapshot)throw Error("对象或版本已变化")
   session.put({...item,selection:row.range})
 }
 const [waiting,wait]=useState(false)
 async function ask(){
   if(!item.selection||!q.trim())throw Error("请先选择位置并输入问题")
   const intent=interaction()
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
    const {reply,record}=await session.request("ask",{fields,question:q})
    let receipt:Receipt={status:"yielded",views:[]}
    if(reply.command){
      try{
       if(!document.hidden&&interaction()===intent&&session.ref.current===session.snapshot){
         const result=executeView(item,reply.command,false)
         const pending=waitForViews(record,result.focus??result.entry)
         if(result.focus)focus(result.focus)
         else session.put(result.entry)
         receipt=await pending
         const revision=await session.flushed()
         if(revision!==record.revision+(result.focus?0:1))receipt.status="failed"
       }
      }catch{receipt.status="failed"}
      record.receipt=receipt
      await session.request("receipt",{id:record.id,target:record.target,...receipt})
    }
    update(rows=>[...rows,record])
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
 {history.filter(row=>row.target===item.target).reverse().map(row=><article key={row.id}>
 <b>{row.question}</b><p>{row.answer}</p>
 <button onClick={()=>session.run(()=>jump(row))}>{row.source.label} · {row.range[0]+1}–{row.range[1]}</button>
 <small> {row.provider} · {{none:"模型解释",pending:"操作未确认",applied:"已确认",failed:"操作未完成",yielded:"已让权"}[row.receipt.status]} {row.receipt.views.join(" / ")}</small>
 <details><summary>提问时的依据</summary>{row.target} · {row.source.retrieved} · {row.time}<p>{JSON.stringify(row.evidence)}</p></details>
 </article>)}
 </section>
}
