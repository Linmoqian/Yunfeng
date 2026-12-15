/** tracks · 科研工作台 · 第三方轨道的声明式注册入口，不执行工具脚本
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
export type Feature={start:number;end:number;label?:string;value?:number}
export type AnnotationTrack={name:string;target:string;source:string;rows:Feature[];color?:string;hidden?:boolean}
export class AnnotationTrackProvider {
 private tracks=new Map<string,AnnotationTrack>()
 constructor(private target:string,private length:number){}
 register(track:AnnotationTrack){
   if(track.target!==this.target||typeof track.source!=="string"||!track.source.trim()||
     typeof track.name!=="string"||!track.name.trim()||this.tracks.has(track.name)||
     !Array.isArray(track.rows)||!track.rows.length||track.rows.some(r=>!Number.isSafeInteger(r.start)||
     !Number.isSafeInteger(r.end)||r.start<0||r.end>this.length||r.start>=r.end||
     (r.value!==undefined&&!Number.isFinite(r.value))||(r.label!==undefined&&typeof r.label!=="string")))
     throw Error("轨道名称、来源、坐标或目标版本不匹配")
   const copy=structuredClone(track)
   this.tracks.set(copy.name,copy)
   return ()=>{if(this.tracks.get(copy.name)===copy)this.tracks.delete(copy.name)}
 }
 read(start:number,end:number){
   return Array.from(this.tracks.values()).flatMap(t=>t.rows.filter(r=>r.start<end&&r.end>start)
     .map(r=>({...r,track:t.name,source:t.source})))
 }
}
export function intervals(text:string,name:string,target:string):AnnotationTrack{
 const bed=/\.bed$/i.test(name)
 const rows=text.split(/\r?\n/).filter(line=>line&&!line.startsWith("#")).map(line=>{
   const x=line.split("\t")
   if(x[0]!==target||x.length<(bed?3:9))throw Error("注释坐标系不符或缺少字段")
   return {start:bed?Number(x[1]):Number(x[3])-1,end:Number(x[bed?2:4]),label:x[bed?3:8]}
 })
 return {target,name,source:name,rows}
}
