/** BioPanel · 科研工作台 · 科研任务工作台入口与活动对象编排
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {BioToolbar} from "./BioToolbar"
import {Ask} from "./Ask"
import {Layers} from "./Layers"
import {Suspense,lazy,useState,useRef} from "react"
import {executeView,type Range} from "./domain"
import {Sequence} from "./Sequence"
import {useWorkspace} from "./useWorkspace"
import {useReceipts} from "./receipts"
import styles from "./Bio.module.css"

const Molecule=lazy(()=>import("./Molecule"))
const Tracks=lazy(()=>import("./Tracks"))
const GenomeView=lazy(()=>import("./Genome"))

export type Props={taskId:string;onGoal:(text:string)=>void}
export function BioPanel(props:Props){
 const [open,toggle]=useState(()=>{
   const params=new URLSearchParams(window.location.search)
   return params.get("task")===props.taskId&&params.get("view")==="bio"
 })
 function changeView(next:boolean){
   const url=new URL(window.location.href)
   if(url.searchParams.get("task")===props.taskId){
     if(next)url.searchParams.set("view","bio")
     else url.searchParams.delete("view")
     window.history.replaceState(window.history.state,"",url)
   }
   toggle(next)
 }
 if(!open)return <button className={styles.entry} onClick={()=>changeView(true)}>生物工作台</button>
 return <Workspace key={props.taskId} {...props} close={()=>changeView(false)}/>
}
function Workspace({taskId,close,onGoal}:Props&{close:()=>void}){
 const session=useWorkspace(taskId)
 const {item,put,run}=session
 const [label,setLabel]=useState("")
 const [preview,show]=useState<{item:typeof item;range:Range}>()
 const focus=preview?.item===item?preview?.range:undefined
 const hover=(range?:Range)=>show(range?{item,range}:undefined)
 const interaction=useRef(0)
 const {confirm,interrupt,waitForViews}=useReceipts()
 const touch=()=>{interrupt();interaction.current++}
 return <aside onPointerDown={touch} onKeyDown={touch} onPointerMove={e=>{if(e.buttons)touch()}} onWheel={touch} aria-label="生物工作台" className={styles.panel}>
 <BioToolbar session={session} close={close}/>
 {item&&<>
 <Suspense fallback={<p>正在载入科学视图…</p>}>
 {item.structure&&<Molecule confirm={confirm} item={item} focus={focus} hover={hover} put={put}/>}
 {item.genome&&<GenomeView confirm={confirm} key={item.target} g={item.genome} selection={focus??item.selection} pick={selection=>put({...item,selection})}/>}
 </Suspense>
 {item.sequence&&<Sequence confirm={confirm} key={item.target} item={item} scores={item.tracks.find(t=>t.name==="pLDDT"&&!t.hidden)?.rows.map(r=>r.value!)??[]} focus={focus} hover={hover} pick={selection=>put({...item,selection})}/>}
 <div className={styles.row}>
 <input placeholder="标记文字" aria-label="标记文字" value={label} onChange={e=>setLabel(e.target.value)}/>
 <button onClick={()=>run(()=>put(executeView(item,{action:"add_marker",label},false,"用户").entry))}>添加标记</button>
 <button onClick={()=>run(()=>put(executeView(item,{action:"undo_operation"},false,"用户").entry))}>撤销标记</button></div>
 <Layers confirm={confirm} item={item} put={put}/>
 {item.tracks.some(t=>!t.hidden)&&typeof ResizeObserver!=="undefined"&&<Suspense fallback={<p>正在载入轨道…</p>}><Tracks confirm={confirm} item={item} focus={focus} hover={hover} pick={selection=>put({...item,selection})}/></Suspense>}
 <Ask waitForViews={waitForViews} key={"ask"+item.target} item={item} session={session} onGoal={onGoal} focus={hover} interaction={()=>interaction.current}/>
 <details><summary>来源与证据 · {item.species}</summary>
 <p>{item.target} · {item.source.label} · {item.source.retrieved}</p>
 <p>{item.source.url} {item.structure?.url}</p>
 <small>SHA-256 · {item.source.checksum} {item.structure?.checksum}</small></details>
 </>}
 </aside>
}
