/** records · 科研工作台 · 解析公开记录与有来源的逐残基置信度
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import type {BioObject} from "./data.js"
import type {Transcript,Range} from "./map.js"
import type {AnnotationTrack} from "./tracks.js"

export type Genome=Transcript & {id:string;species:string;chr:string;size:number;start:number;dna:string;genes:{start:number;end:number;name:string}[];gene:string}
export type Structure={data:string;format:"pdb"|"mmcif";label:string;url?:string;checksum?:string;predicted:boolean;verified?:boolean;mapping?:Mapping[]}
export type Mapping={struct_asym_id:string;chain_id:string;unp_start:number;unp_end:number;start:{residue_number:number};end:{residue_number:number}}
export type Entry=BioObject & {id:string;target:string;species:string;genome?:Genome;tracks:AnnotationTrack[];pdb:string[];genes:string[];structure?:Structure;selection?:Range;camera?:string;zoom?:number}
type RecordData={entryAudit?:{sequenceVersion:number};primaryAccession:string;genes?:{geneName?:{value:string}}[];organism:{scientificName:string};sequence:{value:string;version:number};uniProtKBCrossReferences?:{database:string;id:string;properties?:{key:string;value:string}[]}[];features?:{type:string;description?:string;location:{start:{value:number};end:{value:number}}}[]}
export function uniprot(r:RecordData):Entry{
 const id=r.primaryAccession, version=r.entryAudit?.sequenceVersion??r.sequence.version,target=id+"."+version
 const refs=r.uniProtKBCrossReferences??[]
 const rows=(r.features??[]).flatMap(f=>{
   const start=f.location.start.value-1,end=f.location.end.value
   return start>=0&&end>start&&end<=r.sequence.value.length?[{start,end,label:f.type+" "+(f.description??"")}]:[]
 })
 return {id,target,name:r.genes?.[0]?.geneName?.value??id,species:r.organism.scientificName,sequence:r.sequence.value,
   kind:"Protein",source:{label:"UniProt",version:String(version),url:"https://www.uniprot.org/uniprotkb/"+id,retrieved:new Date().toISOString()},
   tracks:rows.length?[{name:"序列注释",target,source:"UniProt "+target,rows}]:[],
   pdb:refs.filter(x=>x.database==="PDB").map(x=>x.id),
   genes:[...new Set(refs.filter(x=>["EnsemblPlants","Ensembl"].includes(x.database)).flatMap(x=>x.properties?.filter(p=>p.key==="GeneId").map(p=>p.value)??[]))]}
}
export function confidence(text:string){
 if(!/^TITLE .*ALPHAFOLD.*PREDICTION/im.test(text))return []
 const scores=text.split(/\r?\n/).filter(s=>s.startsWith("ATOM  ")&&s.slice(12,16).trim()==="CA")
 .map(s=>parseFloat(s.slice(60,66)))
 return scores.every(n=>n>=0&&n<=100)?scores:[]
}
export type EnsemblTranscript={id:string;strand:number;Exon:{start:number;end:number}[];Translation?:{length:number;start:number;end:number}}
/** 仅在所选转录本的完整翻译与对象一致时建立跨库关系。 */
export function matchTranscript(tx:EnsemblTranscript,protein:string,sequence:string){
 const tr=tx.Translation
 if(!tr||protein.trim()!==sequence||tr.length!==sequence.length)throw Error("该转录本与蛋白质不完全对应，已停止联动")
 return {id:tx.id,strand:tx.strand,length:tr.length,cds:[tr.start-1,tr.end],exons:tx.Exon.map(e=>[e.start-1,e.end])}
}
