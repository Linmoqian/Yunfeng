/** map · 科研工作台 · 外显子按转录方向拼接，剪接点保留多个物理区间
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
export type Range = [number,number]
export type Transcript = {assembly:string; strand:number; exons:number[][]; cds:number[]; length:number}
export function spans(t:Transcript,coding=true){
 let base=0
 return [...t.exons].sort((a,b)=>t.strand*(a[0]-b[0])).flatMap(([a,b])=>{
   const lo=coding?Math.max(a,t.cds[0]):a,hi=coding?Math.min(b,t.cds[1]):b
   if(hi<=lo)return []
   const offset=base
   base+=hi-lo
   return [{lo,hi,offset}]
 })
}
export function fromProtein(t:Transcript,[start,end]:Range):Range[]{
 if(start<0||end>t.length||start>=end)return []
 return spans(t).flatMap(({lo,hi,offset})=>{
   const a=Math.max(0,start*3-offset),b=Math.min(hi-lo,end*3-offset)
   if(b<=a)return []
   return [t.strand===1?[lo+a,lo+b]:[hi-b,hi-a]] as Range[]
 })
}
export function project(t:Transcript,[start,end]:Range,assembly:string):Range|null {
 if(t.assembly!==assembly||start>=end)return null
 const hits=spans(t).flatMap(({lo,hi,offset})=>{
   const a=Math.max(lo,start),b=Math.min(hi,end)
   if(a>=b)return []
   return t.strand===1?[offset+a-lo,offset+b-lo]:[offset+hi-b,offset+hi-a]
 })
 const a=Math.floor(Math.min(...hits)/3),b=Math.min(t.length,Math.ceil(Math.max(...hits)/3))
 return a<b?[a,b]:null
}
/** 只在等长且无歧义的 SIFTS 区段内转换，返回零基位置。 */
export function residuePosition(rows:import("./records.js").Mapping[],chain:string,label:number){
 const hits=new Set(rows.filter(m=>m.struct_asym_id===chain&&label>=m.start.residue_number&&label<=m.end.residue_number&&
   m.unp_end-m.unp_start===m.end.residue_number-m.start.residue_number)
   .map(m=>m.unp_start-1+label-m.start.residue_number))
 return hits.size===1?[...hits][0]:null
}

/** 按转录方向访问窗口，与染色体长度无关。 */
export function nucleotides(g:Transcript & {start:number;dna:string},kind:string,start:number,size:number){
 const reverse=g.strand<0&&kind!=="DNA"
 const blocks=kind==="DNA"?[{lo:g.start,hi:g.start+g.dna.length,offset:0}]:spans(g,kind==="CDS")
 const out:{pos:number;letter:string}[]=[]
 for(const b of blocks){
   for(let k=Math.max(0,start-b.offset);k<Math.min(b.hi-b.lo,start+size-b.offset);k++){
     const pos=reverse?b.hi-k-1:b.lo+k,nt=g.dna[pos-g.start]??"N"
     const base=reverse?("TGCA"["ACGT".indexOf(nt)]??"N"):nt
     out.push({pos,letter:kind==="RNA"&&base==="T"?"U":base})
   }
 }
 return out
}
