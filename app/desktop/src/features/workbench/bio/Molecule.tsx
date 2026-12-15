/** Molecule · 科研工作台 · 单一 Mol* 视口，用真实原子索引反查残基，切换对象即释放
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {useEffect,useRef,useState} from "react"
import {PluginContext} from "molstar/lib/mol-plugin/context"
import {DefaultPluginSpec} from "molstar/lib/mol-plugin/spec"
import {StructureElement,StructureProperties as P,Unit} from "molstar/lib/mol-model/structure"
import {OrderedSet} from "molstar/lib/mol-data/int"
import {PLDDTConfidenceColorThemeProvider} from "molstar/lib/extensions/model-archive/quality-assessment/color/plddt"
import {residuePosition,type Entry,type Range} from "./domain"
import styles from "./Bio.module.css"

type Props={confirm:import("./receipts").Confirm;item:Entry;focus?:Range;hover:(r?:Range)=>void;put:(item:Entry)=>void}
export default function Molecule(props:Props){
 const root=useRef<HTMLDivElement>(null),latest=useRef(props)
 latest.current=props
 const [note,set]=useState("正在加载结构…")
 const [location,locate]=useState("")
 const brush=useRef<(r?:Range)=>void>(()=>{})
 const {item,focus}=props
 const source=item.structure!
 useEffect(()=>{
   let gone=false
   const plugin=new PluginContext(DefaultPluginSpec())
   async function render(){
     await plugin.init()
     if(gone)return plugin.dispose()
     if(!await plugin.mountAsync(root.current!))throw Error("WebGL 不可用")
     const data=await plugin.builders.data.rawData({data:source.data})
     const builder=plugin.builders.structure
     const trajectory=await builder.parseTrajectory(data,source.format)
     const model=await builder.createModel(trajectory)
     const structure=await builder.createStructure(model)
     const s=structure.obj!.data
     if(source.predicted){
       plugin.representation.structure.themes.colorThemeRegistry.add(PLDDTConfidenceColorThemeProvider)
     }
     const component=await builder.tryCreateComponentStatic(structure,"polymer")
     await builder.representation.addRepresentation(component??structure,{type:plugin.representation.structure.registry.get(component?"cartoon":"ball-and-stick"),
       color:source.predicted?PLDDTConfidenceColorThemeProvider:plugin.representation.structure.themes.colorThemeRegistry.get("chain-id")})
     if(gone)return
     if(item.camera)plugin.managers.camera.setSnapshot(JSON.parse(item.camera),0)
     const position=(l:StructureElement.Location)=>source.verified?P.residue.auth_seq_id(l)-1:
       residuePosition(source.mapping??[],P.chain.label_asym_id(l),P.residue.label_seq_id(l))
     const indices=s.units.filter(Unit.isAtomic).map(unit=>{
       const loc=StructureElement.Location.create(s,unit)
       const positions=Array.from(unit.elements,e=>{loc.element=e;return position(loc)})
       return {unit,positions}
     })
     const covered=new Set(indices.flatMap(u=>u.positions).filter(i=>i!==null))
     const status=covered.size?"结构覆盖 "+covered.size+" / "+item.sequence.length:"无已核实的序列映射"
     set(status)
     brush.current=r=>{
       const parts:StructureElement.Loci["elements"][number][]=[]
       if(r)for(const {unit,positions} of indices){
         const ids:number[]=[]
         positions.forEach((p,i)=>{if(p!==null&&p>=r[0]&&p<r[1])ids.push(i)})
         if(ids.length)parts.push({unit,indices:OrderedSet.ofSortedArray(Int32Array.from(ids)) as OrderedSet<UnitIndex>})
       }
       plugin.managers.interactivity.lociHighlights.clearHighlights()
       if(parts.length)plugin.managers.interactivity.lociHighlights.highlightOnly({loci:StructureElement.Loci(s,parts)})
       if(r)latest.current.confirm("structure",r,parts.length>0)
       set(r&&covered.size&&!parts.length?"该选区没有已解析的对应残基":status)
     }
     brush.current(latest.current.focus??latest.current.item.selection)
     function hit(loci:unknown,click=false){
       if(!loci||typeof loci!=="object"||!("kind" in loci)||loci.kind!=="element-loci"){
         if(!click)latest.current.hover()
         return
       }
       const l=StructureElement.Loci.getFirstLocation(loci as StructureElement.Loci)
       if(!l||!Unit.isAtomic(l.unit))return
       const p=position(l)
       locate("模型 "+l.unit.model.modelNum+" · "+P.chain.auth_asym_id(l)+" "+P.residue.auth_seq_id(l)+P.residue.pdbx_PDB_ins_code(l)+" · label "+P.chain.label_asym_id(l)+" "+P.residue.label_seq_id(l))
       if(p===null||p<0||p>=item.sequence.length)return
       if(click)latest.current.put({...latest.current.item,selection:[p,p+1]})
       else latest.current.hover([p,p+1])
     }
     plugin.behaviors.interaction.click.subscribe(e=>hit(e.current.loci,true))
     plugin.behaviors.interaction.hover.subscribe(e=>hit(e.current.loci))
     const camera=plugin.canvas3d!.camera
     const save=()=>{if(!gone)latest.current.put({...latest.current.item,camera:JSON.stringify(camera.getSnapshot())})}
     root.current?.addEventListener("pointerup",save,{signal:controller.signal})
   }
   const controller=new AbortController()
   void render().catch(e=>{if(!gone)set("结构载入失败 · "+e.message)})
   return ()=>{gone=true;controller.abort();brush.current=()=>{};if(plugin.isInitialized)plugin.dispose()}
 },[source])
 useEffect(()=>brush.current(focus??item.selection),[focus,item.selection])
 return <section><div className={styles.canvas} ref={root}/><small>{note}　{location}</small></section>
}
type UnitIndex=import("molstar/lib/mol-model/structure").StructureElement.UnitIndex
