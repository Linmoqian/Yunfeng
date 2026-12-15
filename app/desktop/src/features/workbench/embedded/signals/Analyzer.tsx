// 嵌入式工作台的本地信号分析。
// Created on 2026-12-16
// @author: https://github.com/Linmoqian
import { useMemo, useState } from "react";
import type { Track } from "../Timeline";
import { dbc, decode } from "./decode";
import { generate } from "./signal";
import styles from "./Signals.module.css";
import { Readout } from "./Readout";

export function Analyzer({tracks}:{tracks:Track[]}) {
  const [id,select]=useState(tracks[0]?.id??"");
  const track=tracks.find(t=>t.id===id);
  return <section className={styles.panel} aria-label="信号分析">
    <div>
      <label>数据源<select value={id} onChange={e=>select(e.target.value)}>
        {tracks.map(t=><option key={t.id} value={t.id}>{t.resource} · {t.id}</option>)}
        {!!id && !track && <option value={id}>来源不可用</option>}
        <option value="">信号发生器</option>
      </select></label>
      {!id && <strong>模拟数据</strong>}
      {track?.offline && <strong>通道已断开，仅分析本地缓存</strong>}
    </div>
    {track ? <Input key={id} rows={track.rows}/> : id ? <p>请重新打开通道。</p> : <Generator/>}
  </section>;
}

function Generator() {
  const [shape,choose]=useState("正弦");
  const [hz,setHz]=useState("32");
  const data=generate(shape,Number(hz));
  return <>
    <div>
      <label>模拟波形<select value={shape} onChange={e=>choose(e.target.value)}>
        {["正弦","双音","方波","三角波","锯齿波"].map(v=><option key={v}>{v}</option>)}
      </select></label>
      <label>基频 Hz<input type="number" value={hz} onChange={e=>setHz(e.target.value)}/></label>
    </div>
    {data.length?<Readout key={shape+hz} samples={data} sim/>:<p>频率必须大于零，最高分量须低于 512 Hz。</p>}
  </>;
}

export function ReplayAnalysis({rows}:{rows:Track["rows"]}) {
  return <section className={styles.panel} aria-label="本页信号分析"><Input rows={rows}/></section>;
}

function Input({rows}:{rows:Track["rows"]}) {
  const can=rows.some(r=>r.frame);
  const [key,select]=useState("");
  const [protocol,setProtocol]=useState("FireWater");
  const {channels,interrupted}=useMemo(()=>can?dbc(rows):decode(rows,protocol),[can,rows,protocol]);
  const name=key || [...channels.keys()][0];
  const data=channels.get(name)?.slice(-4096)??[];
  return <>
    <div>
      {can?<strong>CAN · DBC</strong>:<label>输入协议<select value={protocol} onChange={e=>{select("");setProtocol(e.target.value);}}>
        <option>FireWater</option><option>JustFloat</option>
      </select></label>}
      <label>分析通道<select value={name??""} onChange={e=>select(e.target.value)}>
        {!!key && !channels.has(key) && <option value={key}>信号不可用</option>}
        {[...channels.keys()].map(k=><option key={k}>{k}</option>)}
      </select></label>
    </div>
    {interrupted && <p>缺批或无效帧，仅显示重新同步后的连续数据</p>}
    <Readout key={protocol+name} samples={data} sim={false}/>
  </>;
}
