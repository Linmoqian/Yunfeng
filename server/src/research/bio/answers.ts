// 生物工作台 · 问答与视图回执独立于研究任务的目标和版本
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import type {Entry} from "./records.js"
import type {Range} from "./map.js"
export type ViewName="sequence"|"tracks"|"structure"|"genome"|"layers"
export type Receipt={status:"pending"|"applied"|"yielded"|"failed"|"none";views:ViewName[]}
export type Answer={
 id:string;target:string;revision:number;range:Range;digest:string;provider:string;time:string
 source:Entry["source"];question:string;answer:string;action?:string;receipt:Receipt
 evidence:unknown;expected:ViewName[]
}
export function requiredViews(item:Entry,action:string):ViewName[]{
 if(!["highlight_location","focus_location"].includes(action))return ["layers"]
 const names:ViewName[]=["sequence"]
 if(item.structure)names.push("structure")
 if(item.genome)names.push("genome")
 if(item.tracks.some(t=>!t.hidden))names.push("tracks")
 return names
}
