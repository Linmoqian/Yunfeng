/** Sequence · 科研工作台 · 序列仅渲染当前位置附近的固定窗口
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useState,useEffect} from "react"
import type {Entry,Range} from "./domain"
import styles from "./Bio.module.css"
export function Sequence({item,pick,hover,focus,scores,confirm}:{confirm:import("./receipts").Confirm;item:Entry;pick:(r:Range)=>void;hover:(r?:Range)=>void;focus?:Range;scores:number[]}){
 const [pos,setPos]=useState("")
 const [size,resize]=useState(80)
 const [at,setAt]=useState(0)
 const seq=item.sequence,r=item.selection
 const start=Math.min(Math.max(0,seq.length-size),Math.max(0,at))
 useEffect(()=>{
   const target=focus??r
   if(target&&(target[0]<start||target[0]>=start+size))setAt(Math.max(0,target[0]-8))
   if(focus)confirm("sequence",focus)
 },[focus,r])
 function goto(a:number,b:number){
   if(Number.isInteger(a)&&Number.isInteger(b)&&a>=0&&b<=seq.length&&b>a){pick([a,b]);setAt(Math.max(0,a-8))}
 }
 return <section>
 <div className={styles.row}><b>{item.kind} · {seq.length.toLocaleString()}</b>
 <button onClick={()=>setAt(Math.max(0,start-size))}>上一段</button>
 <span>{start+1} – {Math.min(seq.length,start+size)}</span>
 <button onClick={()=>setAt(Math.min(seq.length-1,start+size))}>下一段</button>
 <select aria-label="显示长度" value={size} onChange={e=>resize(+e.target.value)}>{[40,80,160,320].map(n=><option key={n}>{n}</option>)}</select>
 <form onSubmit={e=>{e.preventDefault();const [a,b=a]=pos.split(/[-–:]/).map(Number);goto(a-1,b)}}>
 <input aria-label="区间" style={{width:94}} placeholder="起点-终点" value={pos} onChange={e=>setPos(e.target.value)}/><button>定位</button></form>
 {r&&<button onClick={()=>{setAt(Math.max(0,r[0]-8));void navigator.clipboard?.writeText(seq.slice(...r))}}>复制 {r[0]+1}–{r[1]}</button>}</div>
 <div className={styles.bases} onMouseLeave={()=>hover()}>{Array.from(seq.slice(start,start+size),(letter,k)=>{
 const i=k+start,n=scores[i]
 const color=n!==undefined?n>=90?"#0053d6":n>=70?"#16889b":n>=50?"#a87800":"#d14b19":
 "AG".includes(letter)?"#087c72":"CTU".includes(letter)?"#ac5418":"DE".includes(letter)?"#a5366b":"#535ea7"
 return <button key={i} style={{color}} aria-label={i+1+" "+letter} title={i+1+" "+letter+(n==null?"":" · pLDDT "+n)}
 aria-pressed={!!r&&i>=r[0]&&i<r[1]} data-focus={!!focus&&i>=focus[0]&&i<focus[1]}
 onMouseEnter={()=>hover([i,i+1])} onClick={e=>pick(e.shiftKey&&r?[Math.min(r[0],i),Math.max(r[1],i+1)]:[i,i+1])}>{letter}</button>
 })}</div>
 <small>单击选择 · Shift 扩展区间</small>
 </section>
}
