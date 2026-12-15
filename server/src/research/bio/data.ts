/** data · 科研工作台 · 序列与其来源始终一起传递
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
export type DataProvenance = {label:string; version?:string; url?:string; retrieved:string; checksum?:string}
export type BioObject = {name:string;kind:"DNA"|"RNA"|"Protein"; sequence:string; source:DataProvenance}
export function fasta(text:string,label:string,override?:BioObject["kind"]):BioObject[] {
  if (!text.trim().startsWith(">")) throw Error("需要 FASTA 标题")
  return text.trim().slice(1).split(/\r?\n>/).map(row=>{
    const [name,...lines]=row.split(/\r?\n/)
    const sequence=lines.join("").replace(/\s/g,"").toUpperCase()
    if(!name.trim()||!/^[A-Z*]+$/.test(sequence)) throw Error("无效 FASTA 序列")
    const kind=override??(/^[ACGTN]+$/.test(sequence)?"DNA":/^[ACGUN]+$/.test(sequence)?"RNA":"Protein")
    if(kind!=="Protein" && (!/^[ACGTUNRYSWKMBDHV]+$/.test(sequence)||sequence.includes(kind==="DNA"?"U":"T"))) throw Error("字母表不匹配")
    return {name,kind,sequence,source:{label,retrieved:new Date().toISOString()}}
  })
}
