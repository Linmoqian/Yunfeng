/** Transcripts · 科研工作台 · 以明确的转录本和参考组装建立双向跨库定位
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useEffect,useRef,useState} from "react"
import {resource} from "./Catalog"
import {matchTranscript,type EnsemblTranscript,type Entry} from "./domain"
import type {Session} from "./useWorkspace"
import styles from "./Bio.module.css"
type Gene={id:string;species:string;seq_region_name:string;assembly_name:string;start:number;end:number;Transcript:EnsemblTranscript[]}
const api="https://rest.ensembl.org/"
export function Transcripts({item,session}:{item:Entry;session:Session}){
 const [gene,select]=useState<Gene>()
 const controller=useRef<AbortController|null>(null)
 useEffect(()=>()=>controller.current?.abort(),[])
 function begin(){
   controller.current?.abort()
   controller.current=new AbortController()
   return AbortSignal.any([controller.current.signal,AbortSignal.timeout(30000)])
 }
 async function lookup(id:string){
   const response=await resource(api+"lookup/id/"+encodeURIComponent(id)+"?expand=1;content-type=application/json",begin())
   select(await response.json())
 }
 async function attach(g:Gene,tx:EnsemblTranscript){
   const signal=begin()
   const get=(path:string)=>resource(api+path,signal)
   const protein=await (await get("sequence/id/"+encodeURIComponent(tx.id)+"?type=protein;content-type=text/plain")).text()
   const mapping=matchTranscript(tx,protein,item.sequence)
   const region=encodeURIComponent(g.species)+"/"+encodeURIComponent(g.seq_region_name)
   const chr=await (await get("info/assembly/"+region+"?content-type=application/json")).json()
   if(chr.assembly_name!==g.assembly_name)throw Error("参考组装版本变化")
   const genes=await (await get("overlap/region/"+region+":"+Math.max(1,g.start-30000)+"-"+Math.min(chr.length,g.end+30000)+"?feature=gene;content-type=application/json")).json()
   const chunks=[]
   for(let start=g.start;start<=g.end;start+=100000){
     const end=Math.min(g.end,start+99999)
     const dna=(await (await get("sequence/region/"+region+":"+start+".."+end+":1?content-type=text/plain")).text()).trim()
     if(dna.length!==end-start+1)throw Error("碱基区间缺失")
     chunks.push(dna)
   }
   if(session.ref.current!==session.snapshot)throw Error("对象已更新，请重新选择")
   session.put({...item,genome:{...mapping,assembly:g.assembly_name,species:g.species,chr:g.seq_region_name,
     size:chr.length,gene:g.id,start:g.start-1,dna:chunks.join(""),
     genes:genes.map((x:Gene&{external_name?:string})=>({name:x.external_name??x.id,start:x.start-1,end:x.end}))}})
 }
 if(!item.genes.length)return null
 return <details><summary>Ensembl · 关联基因与转录本</summary>
 <div className={styles.row}>{item.genes.map(id=><button key={id} onClick={()=>session.run(()=>lookup(id))}>{id}</button>)}</div>
 {gene&&<div className={styles.row}>{gene.assembly_name} {gene.Transcript.map(tx=>
 <button disabled={!tx.Translation} key={tx.id} onClick={()=>session.run(()=>attach(gene,tx))}>{tx.id} · {tx.Translation?.length??"非编码"}</button>)}</div>}
 </details>
}
