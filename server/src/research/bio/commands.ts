/** commands · 科研工作台 · 界面与选区助手共用命令校验，不执行任意脚本
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import type { Entry } from "./records.js"
import type { Range } from "./map.js"
import { AnnotationTrackProvider,type AnnotationTrack } from "./tracks.js"

export function executeView(entry:Entry,c:Record<string,unknown>,busy:boolean,author="Agent"):{entry:Entry;focus?:Range}{
 if(busy)throw Error("用户正在操作，已让权")
 const tracks=[...entry.tracks]
 switch(c.action){
 case "focus_location":case "highlight_location":{
   const start=Number(c.start)-1,end=Number(c.end)
   if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||start>=end||end>entry.sequence.length)throw Error("聚焦坐标无效")
   return {entry,focus:[start,end]}
 }
 case "add_marker":{
   if(!entry.selection||typeof c.label!=="string"||!c.label.trim())throw Error("需要选区和标记文字")
   const [start,end]=entry.selection
   tracks.push({name:author+" · "+c.label.slice(0,45)+" #"+(tracks.length+1),source:author+" 标记",target:entry.target,rows:[{start,end,label:c.label.slice(0,500)}],color:"#bc701c"})
   break
 }
 case "undo_operation":{
   const i=tracks.map(t=>t.source).lastIndexOf(author+" 标记")
   if(i<0)throw Error("没有可撤销标记")
   tracks.splice(i,1)
   break
 }
 case "register_track":{
   const provider=new AnnotationTrackProvider(entry.target,entry.sequence.length)
   for(const t of tracks)provider.register(t)
   provider.register(c.track as AnnotationTrack)
   tracks.push(c.track as AnnotationTrack)
   break
 }
 case "set_track_visibility":{
   const i=tracks.findIndex(t=>t.name===c.name)
   if(i<0||typeof c.visible!=="boolean")throw Error("图层无效")
   tracks[i]={...tracks[i],hidden:!c.visible}
   break
 }
 default:throw Error("未知视图操作")
 }
 return {entry:{...entry,tracks}}
}
