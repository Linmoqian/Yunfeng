/* 按硬件进程时钟对齐事件，缺口切断信号曲线。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import {useState} from "react";
import type {Row} from "./SerialConsole";
import styles from "./Serial.module.css";

export type Track={id:string;resource:string;clockId?:string;clock:string;rows:Row[];offline?:boolean};
export type Marker={id:string;at:number;label:string;clockId?:string};
type Sample={time:number;value:number;breakBefore:boolean};
type Range={from:number;to:number};

function series(rows:Row[]) {
  const groups=new Map<string,Sample[]>();
  let cut=0;
  for(const row of rows) {
    if(row.gap || row.frame?.dbc?.reason) cut=row.seq;
    const values=row.frame ? row.frame.dbc?.signals??[] :
      [...row.text.matchAll(/([\w.-]{1,40})\s*[:=]\s*(-?\d+(?:\.\d+)?)(?:\s*([a-zA-Z%]+))?/g)]
        .map(([,name,v,unit])=>({name,value:Number(v),unit:unit??""}));
    for(const {name,value,unit} of values) {
      if(!Number.isFinite(value)) continue;
      const key=(row.frame?(row.frame.extended?"EXT ":"STD ")+"0x"+row.frame.canId.toString(16)+" · ":"")+name+" "+unit;
      if(!groups.has(key) && groups.size>=16) continue;
      const samples=groups.get(key)??[];
      samples.push({time:row.timeUs,value,breakBefore:cut===row.seq || (samples.length>0 && cut>0 &&
        samples[samples.length-1].time<(rows.find(r=>r.seq===cut)?.timeUs??0))});
      groups.set(key,samples);
    }
  }
  return [...groups];
}

function Curve({name,points,range,markers}:{name:string;points:Sample[];range:Range;markers:Marker[]}) {
  const samples=points.filter(p=>p.time>=range.from && p.time<=range.to);
  if(!samples.length)return null;
  const values=samples.map(p=>p.value);
  const min=Math.min(...values),max=Math.max(...values);
  const x=(time:number)=>4+592*(time-range.from)/Math.max(1,range.to-range.from);
  const y=(value:number)=>max===min?35:60-50*(value-min)/(max-min);
  return <figure className={styles.curve}>
    <figcaption>{name} · {min===max?min:min+" 至 "+max}</figcaption>
    <svg role="img" aria-label={name+" 时序曲线"} viewBox="0 0 600 70">
      <path d="M4 10 H596 M4 35 H596 M4 60 H596" stroke="currentColor" opacity=".15"/>
      {markers.map(m=><path key={m.id} d={"M"+x(m.at)+" 0 v70"} stroke="currentColor" strokeDasharray="4 3"><title>{m.label}</title></path>)}
      <path fill="none" stroke="currentColor" strokeWidth="1.8" d={samples.map((p,i)=>
        (!i||p.breakBefore?"M":"L")+x(p.time)+" "+y(p.value)).join(" ")}/>
      {samples.map((p,i)=><circle key={i} cx={x(p.time)} cy={y(p.value)} r="2.7" fill="currentColor">
        <title>{p.time+" µs · "+p.value}</title></circle>)}
    </svg>
  </figure>;
}

function Aligned({tracks,events}:{tracks:Track[];events:Marker[]}) {
  const [zoom,setZoom]=useState(1);
  const [position,seek]=useState(100);
  const times=tracks.flatMap(t=>t.rows.map(r=>r.timeUs)).concat(events.map(m=>m.at));
  const start=Math.min(...times),span=Math.max(1,Math.max(...times)-start);
  const width=Math.max(1,Math.ceil(span/zoom));
  const from=start+Math.round((span-width)*position/100);
  const range={from,to:from+width};
  const markers=events.filter(m=>m.at>=from && m.at<=range.to);
  return <section className={styles.time}>
    <div className={styles.tools}>
      <button type="button" disabled={width<=1} onClick={()=>setZoom(z=>z*2)}>放大时间范围</button>
      <button type="button" disabled={zoom===1} onClick={()=>setZoom(1)}>显示全部</button>
      <input type="range" aria-label="定位时间区间" min="0" max="100" disabled={width>=span}
        value={position} onChange={e=>seek(Number(e.target.value))}/>
    </div>
    <p>{from} – {range.to} µs · 跨度 {(width/1e6).toFixed(6)} s</p>
    {markers.map(m=><p key={m.id}>{m.at} µs · {m.label}</p>)}
    {tracks.map(t=>{
      const rows=t.rows.filter(r=>r.timeUs>=from && r.timeUs<=range.to);
      const gaps=rows.reduce((sum,row)=>sum+row.gap,0);
      return <section key={t.id}>
        <strong>{t.resource} · {rows.length} 条{gaps?" · 缺口 "+gaps+" 批":""}</strong>
        {t.clock && <p>{t.clock}</p>}
        {series(t.rows).map(([name,points])=><Curve key={name} name={name} range={range} markers={markers} points={points}/>)}
        <details><summary>区间记录</summary>
          {rows.map(r=><p key={r.seq}>{r.timeUs} µs · {r.text}</p>)}
        </details>
      </section>;
    })}
  </section>;
}

export function Timeline({tracks,events}:{tracks:Track[];events:Marker[]}) {
  const live=tracks.filter(t=>t.rows.length);
  const clocks=new Set(live.map(t=>t.clockId??"unknown-"+t.id));
  if(!live.length)return <p>打开串口或 CAN 通道后可在此对照时间区间。</p>;
  return <>
    {(clocks.size>1 || live.some(t=>!t.clockId) || events.some(e=>!e.clockId || !clocks.has(e.clockId))) &&
      <p>不同时钟分开显示，无法确认跨时钟事件的先后。</p>}
    {[...clocks].map(key=><Aligned key={key} tracks={live.filter(t=>(t.clockId??"unknown-"+t.id)===key)}
      events={events.filter(e=>e.clockId===key)}/>)}
  </>;
}
