// 嵌入式工作台的本地信号分析。
// Created on 2026-12-16
// @author: https://github.com/Linmoqian
import { useEffect, useState } from "react";
import { filter } from "./signal";
import { Trace, Spectrum, fmt } from "./Plots";
import styles from "./Signals.module.css";

type Capture={samples:number[];trigger?:number};

export function Readout({samples,sim}:{samples:number[];sim:boolean}) {
  const [mode,setMode]=useState("直通");
  const [hz,change]=useState("48");
  const [rate,setRate]=useState(sim?"1024":"");
  const [win,setWin]=useState("矩形");
  const [level,setLevel]=useState("0");
  const [armed,arm]=useState(false);
  const [capture,freeze]=useState<Capture>();
  const [cursor,seek]=useState<number>();
  const [gain,setGain]=useState("1");
  const [bias,setBias]=useState("0");
  const [expanded,expand]=useState(false);
  const raw=capture?.samples??samples;
  const adjusted=raw.map(x=>x*Number(gain)+Number(bias));
  const valid=gain && bias && adjusted.every(x=>Number.isFinite(x) && Math.abs(x)<1e290);
  const data=valid?filter(adjusted,mode,Number(rate),Number(hz)):[];
  const index=Math.max(0,Math.min(data.length-1,cursor??data.length-1));
  const rms=Math.hypot(...data)/Math.sqrt(data.length);
  const stats={"最新值":data[data.length-1],"最小值":Math.min(...data),"最大值":Math.max(...data),"有效值":rms};
  useEffect(()=>{
    if(!armed) return;
    const trigger=data.findIndex((v,i)=>i>0 && data[i-1]<Number(level) && v>=Number(level));
    if(trigger<0) return;
    freeze({samples,trigger});
    seek(trigger);
    arm(false);
  },[armed,data,level,samples]);
  return <>
    <details onToggle={e=>expand(e.currentTarget.open)}>
      <summary><span>分析参数</span><span>{rate ? rate+" Hz" : "设置采样率"} · {mode} · {win}窗</span></summary>
      {expanded && <div>
      <label>采样率 Hz<input type="number" value={rate} readOnly={sim} disabled={armed||!!capture} min="0" max="1000000000"
        placeholder="等间隔采样" onChange={e=>setRate(e.target.value)}/></label>
      <label>信号处理<select disabled={armed||!!capture} value={mode} onChange={e=>setMode(e.target.value)}>
        <option>直通</option><option>低通</option><option>高通</option>
      </select></label>
      {mode!=="直通" && <label>截止 Hz<input disabled={armed||!!capture} type="number" min="0" value={hz} onChange={e=>change(e.target.value)}/></label>}
      <label>窗函数<select value={win} onChange={e=>setWin(e.target.value)}>
        {["矩形","Hann","Hamming","Blackman"].map(v=><option key={v}>{v}</option>)}
      </select></label>
        <label>增益<input type="number" value={gain} disabled={armed||!!capture} onChange={e=>setGain(e.target.value)}/></label>
        <label>偏置<input type="number" value={bias} disabled={armed||!!capture} onChange={e=>setBias(e.target.value)}/></label>
        {data.length>0 && <>
          <span>原值 {fmt(raw[index])} → {fmt(data[index])}</span>
          <a download={sim?"simulation.csv":"signal.csv"} href={"data:text/csv;charset=utf-8,"+encodeURIComponent(
            ["sample,raw,value",...data.map((v,i)=>[i+1,raw[i],v].join(","))].join("\r\n"))}>导出 CSV</a>
        </>}
      </div>}
    </details>
    <div className={styles.trigger}>
      {capture ? <>
        <strong>{capture.trigger===undefined?"已冻结":"触发于第 "+(capture.trigger+1)+" 点"}</strong>
        <button type="button" onClick={()=>{freeze(undefined);seek(undefined);}}>继续观察</button>
      </> : <>
        <label>阈值<input disabled={armed} type="number" value={level} onChange={e=>setLevel(e.target.value)}/></label>
        <button type="button" disabled={!level} onClick={()=>arm(!armed)}>{armed?"取消等待":"等待上升沿"}</button>
        <button type="button" disabled={!data.length||armed} onClick={()=>freeze({samples})}>冻结</button>
      </>}
    </div>
    {data.length>0 ? <>
      <Trace data={data} index={index} seek={seek}/>
      <div className={styles.stats}>{Object.entries(stats).map(([k,v])=>
        <div key={k}>{k}<output aria-label={k}>{fmt(v)}</output></div>)}</div>
      <Spectrum data={data} rate={Number(rate)} win={win}/>
    </> : <p>{!valid?"请核对增益、偏置与数值范围。":samples.length?"请填写采样率，截止频率应大于零且低于采样率一半。":"等待完整数据帧"}</p>}
  </>;
}
