/** Catalog · 科研工作台 · 只把明确输入的查询词和公开记录编号送往数据库
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useRef,useState} from "react"
import {confidence,executeView,fasta,intervals,uniprot,type Entry,type BioObject,type Structure} from "./domain"
import type {Session} from "./useWorkspace"
import styles from "./Bio.module.css"

export async function resource(url:string,signal?:AbortSignal){
 const res=await fetch(url,{signal:signal??AbortSignal.timeout(20000),credentials:"omit",referrerPolicy:"no-referrer"})
 if(!res.ok)throw Error("公开记录不可用 · "+res.status)
 return res
}
async function digest(text:string){
 const buf=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))
 return Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,"0")).join("")
}
function withStructure(item:Entry,s:Structure){
 const tracks=item.tracks.filter(t=>t.name!=="pLDDT")
 const scores=s.predicted&&s.verified?confidence(s.data):[]
 if(scores.length&&scores.length===item.sequence.length)tracks.push({name:"pLDDT",source:s.label,target:item.target,
 rows:scores.map((value,i)=>({start:i,end:i+1,value}))})
 return {...item,camera:undefined,structure:s,tracks}
}
export function Catalog({session}:{session:Session}){
 const {put,item,run}=session
 const [results,list]=useState<Entry[]>([])
 const [query,type]=useState("")
 const [kind,choose]=useState<BioObject["kind"]>()
 const [loading,wait]=useState(false)
 const last=useRef<AbortController|null>(null)
 async function search(offline:boolean){
   last.current?.abort()
   const controller=last.current=new AbortController()
   const url=offline?"/bio/samples.json":"https://rest.uniprot.org/uniprotkb/search?size=12&format=json&query="+encodeURIComponent(query.trim())
   wait(true)
   try{
    const data=await (await resource(url,AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]))).json()
    if(!controller.signal.aborted)list(offline?data:data.results.map(uniprot))
   }finally{if(!controller.signal.aborted)wait(false)}
 }
 async function open(e:Entry){
   if(e.structure){
     const data=await (await resource("/bio/"+e.structure.data)).text()
     if(await digest(data)!==e.structure.checksum)throw Error("结构文件校验失败")
     e=withStructure(e,{...e.structure,data})
   }
   put(session.ref.current.items.find(i=>i.target===e.target)??e);list([])
 }
 async function importFile(file:File){
   const text=await file.text(),name=file.name
   if(/\.(gff3?|bed|json)$/i.test(name)){
     if(!item)throw Error("请先选择注释的目标对象")
     const track=/\.json$/i.test(name)?JSON.parse(text):intervals(text,name,item.target)
     put(executeView(item,{action:"register_track",track},false).entry);return
   }
   if(/\.(pdb|cif|mmcif)$/i.test(name)){
     const predicted=confidence(text).length>0
     const target=crypto.randomUUID()
     put({name,id:name,species:"本地",target,kind:"Protein",sequence:"",genes:[],pdb:[],tracks:[],
       source:{label:name,retrieved:new Date().toISOString(),checksum:await digest(text)},
       structure:{data:text,label:predicted?"AlphaFold 预测":"本地结构 · 来源待核对",format:/\.pdb$/i.test(name)?"pdb":"mmcif",predicted}})
     return
   }
   const checksum=await digest(text)
   put(...fasta(text,name,kind).map((x):Entry=>({...x,source:{...x.source,checksum},id:x.name,species:"本地",target:x.name.split(/\s/)[0],tracks:[],genes:[],pdb:[]})))
 }
 return <>
 <div className={styles.row}>
 <form className={styles.search} onSubmit={e=>{e.preventDefault();if(query.trim())void run(()=>search(false))}}>
 <input aria-label="数据库检索" placeholder="搜索基因、蛋白质或 UniProt 编号" value={query} onChange={e=>type(e.target.value)}/>
 <button disabled={loading}>检索</button></form>
 <button onClick={()=>run(()=>search(true))}>离线样例</button>
 <select aria-label="FASTA 类型" value={kind??""} onChange={e=>choose(e.target.value as BioObject["kind"]||undefined)}>
 <option value="">自动识别</option>{["DNA","RNA","Protein"].map(k=><option key={k}>{k}</option>)}</select>
 <label>导入文件<input aria-label="导入文件" type="file" hidden onChange={e=>{const f=e.target.files?.[0];if(f)void run(()=>importFile(f));e.target.value=""}}/></label>
 </div>
 {results.length>0&&<div className={styles.results}>{results.map(e=><button key={e.id} onClick={()=>run(()=>open(e))}>
 <b>{e.name} · {e.id}</b> {e.species} {e.genome?.assembly} · {e.sequence.length} aa</button>)}</div>}
 </>
}

export function Structures({session,item}:{session:Session;item:Entry}){
 const [code,select]=useState("")
 async function load(){
   if(!code){
     const meta=await (await resource("https://alphafold.ebi.ac.uk/api/prediction/"+encodeURIComponent(item.id))).json()
     const record=meta.find((m:{uniprotSequence:string})=>m.uniprotSequence===item.sequence)
     if(!record||new URL(record.pdbUrl).origin!=="https://alphafold.ebi.ac.uk")throw Error("没有序列完全对应的预测记录")
     const data=await (await resource(record.pdbUrl)).text()
     session.put(withStructure(item,{data,format:"pdb",predicted:true,verified:true,label:record.entryId,url:record.pdbUrl,checksum:await digest(data)}))
   }else{
     const id=code.toLowerCase(),offline=code==="1WKP"&&item.id==="Q9SXZ2"
     const url="https://files.rcsb.org/download/"+code+".cif"
     const data=await (await resource(offline?"/bio/1WKP.cif":url)).text()
     const map=await (await resource(offline?"/bio/1wkp.json":"https://www.ebi.ac.uk/pdbe/api/mappings/uniprot/"+id)).json().catch(()=>({}))
     session.put(withStructure(item,{data,format:"mmcif",label:"PDB "+code,predicted:false,url,
       mapping:map[id]?.UniProt?.[item.id]?.mappings,checksum:await digest(data)}))
   }
 }
 if(item.source.label!=="UniProt")return null
 return <div className={styles.row}><select aria-label="关联结构" value={code} onChange={e=>select(e.target.value)}>
 <option value="">AlphaFold DB</option>{item.pdb.map(c=><option key={c}>{c}</option>)}</select>
 <button onClick={()=>session.run(load)}>加载结构</button><small>{item.structure?.label??"尚未加载关联结构"}</small></div>
}
