// 嵌入式工作台的本地信号分析。
// Created on 2026-12-16
// @author: https://github.com/Linmoqian
import type { Row } from "../SerialConsole";

type Frame={label:string; values:number[]};
function fireWater(bytes:Uint8Array):Frame|undefined {
  const line=new TextDecoder().decode(bytes).trim();
  const fields=line.split(":");
  if(fields.length>2 || (fields.length===2 && fields[0].length>48)) return;
  const values=fields[fields.length-1].split(",").map(v=>v.trim());
  if(values.length>32 || values.some(v=>!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v))) return;
  return {label:fields.length===2 ? fields[0].trim() : "",values:values.map(Number)};
}

function justFloat(bytes:Uint8Array):Frame|undefined {
  if(!bytes.length || bytes.length%4 || bytes.length>128) return;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  return {label:"",values:Array.from({length:bytes.length/4},(_,i)=>view.getFloat32(4*i,true))};
}

// 每次只分析最新连续窗口。窗口首部不一定是帧头，先跳过首个分隔符。
function windowBytes(rows:Row[]) {
  let hex="",cut=false;
  for(let i=rows.length-1;i>=0;i--) {
    const row=rows[i];
    if(!/^(?:[a-f\d]{2})*$/i.test(row.hex)) {cut=true;break;}
    hex=row.hex+hex;
    if(hex.length>131072) {hex=hex.slice(-131072);cut=true;break;}
    if(row.gap || row.seq!==(i?rows[i-1].seq+1:1)) {cut=true;break;}
  }
  const bytes=new Uint8Array(hex.length/2);
  for(let i=0;i<bytes.length;i++) bytes[i]=parseInt(hex.slice(i*2,i*2+2),16);
  return {bytes,cut};
}

export function decode(rows:Row[],protocol:string) {
  const channels=new Map<string,number[]>();
  const {bytes,cut}=windowBytes(rows);
  const binary=protocol==="JustFloat";
  let start=0,skip=cut,interrupted=cut;
  for(let i=0;i<bytes.length;i++) {
    if(binary?!(i-start>=3 && bytes[i]===127 && bytes[i-1]===128 && !bytes[i-2] && !bytes[i-3]):bytes[i]!==10) continue;
    const body=bytes.subarray(start,binary?i-3:i);
    start=i+1;
    if(skip) {skip=false;continue;}
    const frame=binary?justFloat(body):fireWater(body);
    if(!frame || !frame.values.every(Number.isFinite)) {
      channels.clear();
      interrupted=true;
      continue;
    }
    frame.values.forEach((v,j)=>{
      const key=(frame.label?frame.label+" · ":"")+"CH"+(j+1);
      if(!channels.has(key) && channels.size<64) channels.set(key,[]);
      channels.get(key)?.push(v);
    });
  }
  return {channels,interrupted};
}

/** 遇到缺批时所有通道重新开始，同 ID 的解码失败仅截断对应帧的历史。 */
export function dbc(rows:Row[]) {
  const channels=new Map<string,number[]>();
  const versions=new Map<string,string>();
  let interrupted=false;
  rows.forEach(({seq,frame,gap},i)=>{
    if(gap || (i>0 && seq!==rows[i-1].seq+1)) {
      channels.clear();
      interrupted=true;
    }
    if(!frame || frame.rtr) return;
    const prefix=(frame.extended?"EXT ":"STD ")+"0x"+frame.canId.toString(16).toUpperCase()+" · ";
    const db=frame.dbc;
    if(!db?.signals || db.reason || (versions.has(prefix) && versions.get(prefix)!==db.digest)) {
      for(const name of channels.keys()) if(name.startsWith(prefix)) {
        channels.delete(name);
        interrupted=true;
      }
    }
    if(!db?.signals || db.reason) return;
    versions.set(prefix,db.digest);
    for(const signal of db.signals) {
      const name=(prefix+signal.name+" "+signal.unit).trim();
      if(!channels.has(name) && channels.size<64) channels.set(name,[]);
      channels.get(name)?.push(signal.value);
    }
  });
  return {channels,interrupted};
}
