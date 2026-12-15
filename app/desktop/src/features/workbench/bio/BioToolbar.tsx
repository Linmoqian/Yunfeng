/** BioToolbar · 科研工作台 · 按当前对象提供检索、导入和关联视图，所有浮层共用键盘与关闭行为
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useEffect,useId,useRef,useState} from "react"
import {Box,Check,ChevronDown,Dna,FileUp,LibraryBig,LoaderCircle,Waypoints,Search,X,type LucideIcon} from "lucide-react"
import {findEntries,importFile,openEntry,Structures} from "./Catalog"
import {Transcripts} from "./Transcripts"
import type {BioObject,Entry} from "./domain"
import type {Session} from "./useWorkspace"
import styles from "./BioToolbar.module.css"

const labels={
  objects:"切换对象", samples:"离线样例", upload:"导入文件", genes:"Ensembl · 关联基因与转录本",
  structure:"关联结构", results:"检索结果", search:"数据库检索"
}
type Tool=keyof typeof labels

export function BioToolbar({session,close}:{session:Session;close:()=>void}){
  const {item,snapshot,status,error,run}=session
  const [active,setActive]=useState<Tool>()
  const [query,setQuery]=useState("")
  const [results,setResults]=useState<Entry[]>([])
  const [loading,setLoading]=useState(false)
  const root=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLElement|null>(null)
  const search=useRef<HTMLInputElement>(null)
  const request=useRef<AbortController|null>(null)
  const id=useId()
  const expanded=active==="search"||active==="results"

  function dismiss(restore=true){
    request.current?.abort()
    setActive(undefined)
    setLoading(false)
    const last=trigger.current
    if(restore)requestAnimationFrame(()=>last?.focus())
  }
  useEffect(()=>{
    if(!active)return
    const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))dismiss(false)}
    document.addEventListener("pointerdown",outside,true)
    return ()=>document.removeEventListener("pointerdown",outside,true)
  },[active])
  useEffect(()=>()=>request.current?.abort(),[])
  useEffect(()=>{if(active==="search")search.current?.focus()},[active])

  async function lookup(term:string|null){
    request.current?.abort()
    const controller=request.current=new AbortController()
    setResults([])
    setLoading(true)
    try{
      const rows=await findEntries(term,AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]))
      if(!controller.signal.aborted)setResults(rows)
    }catch(e){if(!controller.signal.aborted)throw e}
    finally{if(!controller.signal.aborted)setLoading(false)}
  }
  function button(tool:Tool,Icon:LucideIcon){
    const name=labels[tool]
    return <button type="button" className={styles.tool} aria-label={name} title={tool==="objects"?name+" · "+item?.name:name}
      aria-expanded={tool===active} aria-controls={tool===active?id:undefined}
      onClick={event=>{
        if(active===tool){dismiss();return}
        dismiss(false)
        trigger.current=event.currentTarget
        setActive(tool)
        if(tool==="samples")void run(()=>lookup(null))
      }}><Icon size={17} aria-hidden/>
      {tool==="objects"&&<><span>{item?.name}</span><ChevronDown size={13} aria-hidden/></>}
    </button>
  }
  return <div className={styles.bar} ref={root} onKeyDown={e=>{
    if(e.key==="Escape"&&active){e.stopPropagation();dismiss()}
  }}>
    <header><strong>生物工作台</strong>
      {item?.structure&&<span className={styles.source} title={item.structure.label}>· {item.structure.label}</span>}
      <small role="status">{status}</small>
      <button type="button" className={styles.tool} onClick={close} title="返回对话" aria-label="返回对话"><X size={16}/></button>
    </header>
    <div className={styles.tools} role="toolbar" aria-label="生物对象工具栏" data-expanded={expanded}
      onKeyDown={e=>{
        if(!(e.target instanceof HTMLButtonElement)||!["ArrowLeft","ArrowRight"].includes(e.key))return
        const buttons=Array.from(e.currentTarget.querySelectorAll("button")).filter(b=>b.offsetWidth>0)
        const next=buttons.indexOf(e.target)+(e.key==="ArrowRight"?1:-1)
        buttons[(next+buttons.length)%buttons.length]?.focus()
      }}>
      {item&&<div className={styles.current}>{button("objects",Waypoints)}</div>}
      <div className={styles.compact}>{button("search",Search)}</div>
      <form className={styles.search} onSubmit={e=>{
        e.preventDefault()
        if(!query.trim()){search.current?.focus();return}
        if(!expanded)trigger.current=search.current
        setActive("results")
        void run(()=>lookup(query.trim()))
      }}>
        <button type="submit" title="检索" aria-label="检索"><Search size={16}/></button>
        <input ref={search} aria-label="数据库检索" placeholder="搜索基因、蛋白质或 UniProt 编号" value={query}
          onChange={e=>{setQuery(e.target.value);if(active==="results"){request.current?.abort();setActive("search")}}}/>
        {expanded&&<button type="button" title="关闭检索" aria-label="关闭检索" onClick={()=>dismiss()}><X size={14}/></button>}
      </form>
      <div className={styles.group}>{button("samples",LibraryBig)}{button("upload",FileUp)}</div>
      {item&&(item.genes.length>0||item.source.label==="UniProt")&&<div className={styles.group}>
        {item.genes.length>0&&button("genes",Dna)}
        {item.source.label==="UniProt"&&button("structure",Box)}
      </div>}
    </div>
    {active&&active!=="search"&&<div id={id} className={styles.popup} data-view={active} role="region" aria-label={labels[active]}>
      <div className={styles.heading}><strong>{labels[active]}</strong>
        <button type="button" className={styles.tool} aria-label="关闭面板" onClick={()=>dismiss()}><X size={15}/></button>
      </div>
      {active==="upload"&&<FileImport session={session} close={()=>dismiss()}/>}
      {active==="genes"&&item&&<Transcripts item={item} session={session} close={()=>dismiss()}/>}
      {active==="structure"&&item&&<Structures item={item} session={session} close={()=>dismiss()}/>}
      {["objects","results","samples"].includes(active)&&<>
        {loading?<span role="status"><LoaderCircle size={15}/> 正在读取…</span>:
          (active==="objects"?snapshot.items:results).map(e=>
            <button type="button" key={e.target} className={styles.result} onClick={()=>run(async()=>{
              if(active==="objects")session.put(e)
              else await openEntry(session,e)
              dismiss()
            })}>
              <b>{e.name} · {e.id}</b><small>{e.species} {e.genome?.assembly}</small>
              {item?.target===e.target&&<Check size={15}/>}
            </button>)}
        {!loading&&!error&&active!=="objects"&&!results.length&&<p role="status">没有匹配的记录</p>}
      </>}
      {error&&<p role="alert">{error}</p>}
    </div>}
    {(!active||active==="search")&&error&&<p role="alert">{error}</p>}
  </div>
}

function FileImport({session,close}:{session:Session;close:()=>void}){
  const [kind,choose]=useState<BioObject["kind"]>()
  const input=useRef<HTMLInputElement>(null)
  return <div className={styles.import}>
    <label>FASTA 类型<select value={kind??""} onChange={e=>choose(e.target.value as BioObject["kind"]||undefined)}>
      <option value="">自动识别</option>{["DNA","RNA","Protein"].map(k=><option key={k}>{k}</option>)}
    </select></label>
    <input ref={input} aria-label="选择文件" type="file" hidden onChange={e=>{
      const file=e.target.files?.[0]
      if(file)void session.run(async()=>{await importFile(session,file,kind);close()})
      e.target.value=""
    }}/>
    <button type="button" onClick={()=>input.current?.click()}><FileUp size={15}/>选择文件</button>
    <small>FASTA · PDB / mmCIF · GFF3 / BED · JSON</small>
  </div>
}
