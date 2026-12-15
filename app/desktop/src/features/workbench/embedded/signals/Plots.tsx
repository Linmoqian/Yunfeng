// 嵌入式工作台的本地信号分析。
// Created on 2026-12-16
// @author: https://github.com/Linmoqian
import { useId } from "react";
import { spectrum } from "./spectrum";
import styles from "./Signals.module.css";

export const fmt=(n:number)=>String(+n.toPrecision(6));

function Grid() {
  return <path d="M0 1H600 M0 30H600 M0 60H600 M0 90H600 M0 119H600 M150 0V120 M300 0V120 M450 0V120"
    stroke="currentColor" opacity=".11" fill="none"/>;
}

export function Trace({data,index,seek}:{data:number[];index:number;seek:(i:number)=>void}) {
  const min=Math.min(...data),max=Math.max(...data);
  const x=(i:number)=>data.length===1?300:i*600/(data.length-1);
  const y=(v:number)=>max===min?60:112-104*(v-min)/(max-min);
  return <figure>
    <figcaption><strong>波形</strong><span>{data.length} 点</span>
      <output aria-label="游标读数">#{index+1} · {fmt(data[index])}</output></figcaption>
    <svg role="img" aria-label="信号波形" viewBox="0 0 600 120" preserveAspectRatio="none"
      onClick={e=>{
        const box=e.currentTarget.getBoundingClientRect();
        if(box.width) seek(Math.round((e.clientX-box.left)*(data.length-1)/box.width));
      }}>
      <Grid/>
      <polyline fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke"
        points={data.map((v,i)=>x(i).toFixed(2)+","+y(v).toFixed(2)).join(" ")}/>
      <path stroke="currentColor" strokeDasharray="4 3" d={"M"+x(index)+" 0v120"}/>
      <circle cx={x(index)} cy={y(data[index])} r="4" fill="currentColor"/>
    </svg>
    <input type="range" aria-label="测量游标" min="0" max={data.length-1} value={index} onChange={e=>seek(+e.target.value)}
      onKeyDown={e=>{
        if(e.key!=="ArrowRight" && e.key!=="ArrowLeft") return;
        e.preventDefault();
        seek(Math.max(0,Math.min(data.length-1,index+(e.key==="ArrowRight"?1:-1))));
      }}/>
    <div className={styles.axis}><span>#1</span><span>#{data.length}</span></div>
  </figure>;
}

export function Spectrum({data,rate,win}:{data:number[];rate:number;win:string}) {
  const gradient=useId();
  const fft=spectrum(data,rate,win);
  if(!fft) return <p>频谱需至少 8 个连续等间隔样点，以及该信号的实际采样率。</p>;
  const top=Math.max(...fft.bins)||1;
  const x=(i:number)=>1200*i/fft.n;
  return <figure className={styles.spectrum}>
    <figcaption><strong>FFT 幅度谱</strong><span>去均值 · 分辨率 {fmt(rate/fft.n)} Hz</span>
      {fft.amplitude>0?<output aria-label="频谱峰值">{fmt(fft.hz)} Hz · {fmt(fft.amplitude)}</output>:<span>无交流峰</span>}
    </figcaption>
    <svg role="img" aria-label="幅度谱" viewBox="0 0 600 120" preserveAspectRatio="none">
      <defs><linearGradient id={gradient} x2="0" y2="1">
        <stop stopColor="currentColor"/><stop offset="1" stopColor="currentColor" stopOpacity=".12"/>
      </linearGradient></defs>
      <Grid/>
      <path fill={"url(#"+gradient+")"} stroke="currentColor" strokeWidth="1.5"
        d={"M0 120"+fft.bins.map((v,i)=>"L"+x(i).toFixed(2)+" "+(119-110*v/top).toFixed(2)).join("")+"V120Z"}/>
    </svg>
    <div className={styles.axis}>{[0,1,2,3,4].map(i=><span key={i}>{fmt(rate*i/8)} Hz</span>)}</div>
  </figure>;
}
