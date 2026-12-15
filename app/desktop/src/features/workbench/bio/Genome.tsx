/** Genome · 科研工作台 · JBrowse 的窗口只显示已取得的基因注释，不合成未下载的碱基
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useMemo,useState} from "react"
import {createViewState,JBrowseLinearGenomeView} from "@jbrowse/react-linear-genome-view2"
import {fromProtein,project,spans,type Genome,type Range} from "./domain"
import styles from "./Bio.module.css"
export default function GenomeView({g,selection,pick}:{g:Genome;selection?:Range;pick:(r:Range)=>void}){
 const [whole,toggle]=useState(false)
 const [kind,set]=useState("DNA")
 const [offset,move]=useState(0)
 const [message,say]=useState("")
 const viewState=useMemo(()=>{
   const refName=g.chr,name=g.assembly
   return createViewState({assembly:{name,sequence:{type:"ReferenceSequenceTrack",trackId:"chrom",
     adapter:{type:"FromConfigSequenceAdapter",features:[{refName,start:0,end:g.size,seq:"",uniqueId:"chr"}]}}},
     tracks:[{type:"FeatureTrack",trackId:"genes",name:"基因 · 已载入区间",assemblyNames:[name],
       adapter:{type:"FromConfigAdapter",features:g.genes.map((x,i)=>({...x,refName,uniqueId:String(i),type:"gene"}))}}],
     defaultSession:{name:"染色体",view:{id:"linear",type:"LinearGenomeView",tracks:[
      {type:"FeatureTrack",configuration:"genes",displays:[{type:"LinearBasicDisplay",configuration:"genes-LinearBasicDisplay"}]}]}},
     location:{refName,start:whole?0:Math.max(0,g.start-20000),end:whole?g.size:Math.min(g.size,g.start+g.dna.length+20000)},
     disableAddTracks:true,configuration:{rpc:{defaultDriver:"MainThreadRpcDriver"}}})
 },[g,whole])
 const ranges=selection?fromProtein(g,selection):[]
 const bases=useMemo(()=>{
   const reverse=g.strand<0&&kind!=="DNA"
   const blocks=kind==="DNA"?[{lo:g.start,hi:g.start+g.dna.length}]:spans(g,kind==="CDS")
   return blocks.flatMap(({lo,hi})=>Array.from({length:hi-lo},(_,i)=>{
     const pos=reverse?hi-1-i:lo+i
     const nt=g.dna[pos-g.start]
     const letter=reverse?("TGCA"["ACGT".indexOf(nt)]??"N"):nt
     return {pos,letter:kind==="RNA"&&letter==="T"?"U":letter}
   }))
 },[g,kind])
 return <section><div className={styles.row}><b>{g.gene} · {g.id}</b><small>{g.assembly} · Chr {g.chr} · {g.strand<0?"负链":"正链"}</small>
 <button onClick={()=>toggle(!whole)}>{whole?"返回基因":"整条染色体"}</button></div>
 <div style={{maxHeight:315,overflow:"auto"}}><JBrowseLinearGenomeView viewState={viewState}/></div>
 <div className={styles.row}>{["DNA","RNA","CDS"].map(k=><button key={k} aria-pressed={kind===k} onClick={()=>{set(k);move(0)}}>{k}</button>)}
 <input type="range" aria-label="核酸窗口" min={0} max={Math.max(0,bases.length-80)} value={offset} onChange={e=>move(+e.target.value)}/>
 <small>{message||ranges.map(([a,b])=>a+1+"–"+b).join(" / ")||"选择碱基联动蛋白质"}</small></div>
 <div className={styles.bases}>{bases.slice(offset,offset+80).map(({pos,letter},i)=><button key={pos} title={kind+" "+(i+offset+1)+" · Chr "+g.chr+":"+(pos+1)}
 aria-pressed={ranges.some(([a,b])=>pos>=a&&pos<b)} onClick={()=>{
 const r=project(g,[pos,pos+1],g.assembly)
 say(r?"":"当前碱基不对应蛋白质残基")
 if(r)pick(r)
 }}>{letter}</button>)}</div></section>
}
