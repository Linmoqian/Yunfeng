/** Layers · 科研工作台 · 独立图层按来源排序、设置样式和卸载
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useEffect} from "react"
import type {Entry} from "./domain"
import styles from "./Bio.module.css"
export function Layers({item,put,confirm}:{confirm:import("./receipts").Confirm;item:Entry;put:(e:Entry)=>void}){
 useEffect(()=>confirm("layers",item),[item])
 return <details open><summary>图层 · {item.tracks.length}</summary>
 {item.tracks.map((t,i)=>{
   const tracks=[...item.tracks]
   const update=(patch:Partial<typeof t>)=>{tracks[i]={...t,...patch};put({...item,tracks})}
   return <div className={styles.row} key={t.name}>
   <input type="checkbox" aria-label={"显示"+t.name} checked={!t.hidden} onChange={()=>update({hidden:!t.hidden})}/>
   <input type="color" aria-label={"颜色"+t.name} value={t.color??"#298676"} onChange={e=>update({color:e.target.value})}/>
   <span>{t.name}</span><small>{t.source}</small>
   <button disabled={!i} onClick={()=>{tracks.splice(i,1);tracks.splice(i-1,0,t);put({...item,tracks})}}>上移</button>
   <button onClick={()=>put({...item,tracks:tracks.filter(x=>x!==t)})}>卸载</button>
   {t.name==="pLDDT"&&<button onClick={()=>{
     const n=t.rows.find(r=>r.value!<70&&r.start>=(item.selection?.[1]??0))??t.rows.find(r=>r.value!<70)
     if(n)put({...item,selection:[n.start,n.end]})
   }}>下一处低于 70</button>}
   {item.selection&&t.rows.filter(r=>r.start<item.selection![1]&&r.end>item.selection![0]).slice(0,3).map((r,j)=>
   <small key={j}>{r.start+1}–{r.end} {r.label??r.value}</small>)}
   </div>
 })}
 </details>
}
