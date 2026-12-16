/* 核对原任务和程序的清单回执，未知状态保留待核实标识。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import {Timeline,type Track} from "./Timeline";
import type { Source } from "./SerialConsole";
import styles from "./Operations.module.css";

const labels = {dispatching:"已受理",running:"执行中", succeeded:"清单已执行", cancelled:"已取消", failed:"执行失败",
  interrupted:"执行中断", unknown:"结果待核实"};
type Item = Source & { id:string; digest:string; state:keyof typeof labels;action?:string;buildId?:string;
  board?:string;stage?:string;verified?:boolean;reason?:string;gap?:{at:number;resumedAt?:number};
  boot?:{clockId?:string;state:string;timeUs?:number;resource?:string;seq?:number;reason?:string} };
function boot(item:Item) {
  return item.boot?.state==="passed"?"启动通过":item.boot?.state==="failed"?"版本不符":"启动未验证";
}

export function Operations({source,tracks,firmware}:{source:Source;tracks:Track[];firmware:boolean}) {
  const [items,update]=useState<Item[]>([]);
  const [attempt,refresh]=useState(0);
  const [message,show]=useState("正在核对操作记录");
  const {taskId,nodeId,memberId}=source;
  useEffect(()=>{
    const request=new AbortController();
    const path="/api/hardware/workspaces/"+[taskId,nodeId,memberId].map(encodeURIComponent).join("/")+"/operations";
    async function read() {
      try {
        const response=await fetch(path,{signal:request.signal,cache:"no-store"});
        if (!response.ok) throw Error();
        const {items}=await response.json();
        if (!Array.isArray(items) || !items.every(row=>row.taskId===taskId && row.nodeId===nodeId
          && row.memberId===memberId && typeof row.id==="string" && /^[a-f0-9]{64}$/.test(row.digest)
          && Object.hasOwn(labels,row.state))) throw Error();
        if (!request.signal.aborted) {
          const visible=firmware?items.filter(item=>item.action==="firmware.flash"):items;
          update(visible);
          show(visible.length ? "" : "当前任务还没有操作记录");
        }
      } catch {
        if (!request.signal.aborted) { update([]); show("无法核对操作记录"); }
      }
    }
    void read();
    return ()=>request.abort();
  },[taskId,nodeId,memberId,attempt,firmware]);
  return <section className={styles.panel} aria-label="操作回执">
    <header><strong>操作记录</strong>
      <button type="button" onClick={()=>refresh(n=>n+1)}><RefreshCw size={14} />刷新操作记录</button>
    </header>
    {message && <p role="status">{message}</p>}
    {!firmware && <Timeline tracks={tracks} events={items.flatMap(row=>row.boot?.timeUs===undefined?[]:[
      {id:row.id,at:row.boot.timeUs,clockId:row.boot.clockId,label:row.buildId+" · "+boot(row)}])}/>}
    {items.map(row=><article key={row.id}>
      {row.action==="firmware.flash"?<>
        <span>{row.board} · {row.buildId}</span>
        <strong>{row.state==="succeeded" && row.verified?"写入校验通过":labels[row.state]}</strong>
        <p>{row.id} · {row.stage} · {boot(row)} {row.boot?.reason??row.reason}</p>
        {row.boot?.seq && <p>{row.boot.resource} · 第 {row.boot.seq} 批 · {row.boot.timeUs} µs</p>}
        {row.gap && <p>串口交接缺口 · {row.gap.resumedAt ? row.gap.resumedAt-row.gap.at+" ms":"未确认恢复"}</p>}
      </>:<><span>{row.id}</span><strong>{labels[row.state]}</strong></>}
      <code title={row.digest}>SHA-256 · {row.digest.slice(0,16)}</code>
    </article>)}
  </section>;
}
