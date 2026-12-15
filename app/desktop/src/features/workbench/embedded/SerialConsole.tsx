/* 按任务、宿主、实例和操作号订阅串口，暂停显示时继续接收。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { Analyzer } from "./signals/Analyzer";
import { Operations } from "./Operations";
import type {Track} from "./Timeline";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./Serial.module.css";
import { useSelection } from "./Selection";
import { RecordButton } from "./Recording";

export type Source = { taskId: string; nodeId: string; memberId: string };
type Channel = { id: string; resource: string; baud: number; kind?:"can" };
class Interrupted extends Error {}
export type Dbc={source:string;version:string;digest:string;reason?:string;signals?:{name:string;value:number;unit:string}[]};
export type Row = { seq: number; timeUs: number; text: string; hex: string; gap: number;
  frame?:{canId:number;extended:boolean;rtr:boolean;dlc:number;deviceUs:number;dbc?:Dbc} };

function endpoint({ taskId, nodeId, memberId }: Source) {
  return "/api/hardware/workspaces/" + [taskId, nodeId, memberId].map(encodeURIComponent).join("/") + "/uart";
}

async function load(source: Source, suffix: string, signal: AbortSignal) {
  const response = await fetch(endpoint(source) + suffix, { cache: "no-store", signal });
  if (response.status === 503) throw new Interrupted();
  if (!response.ok) throw Error("读取失败");
  const data = await response.json();
  if (data.taskId !== source.taskId || data.nodeId !== source.nodeId || data.memberId !== source.memberId) {
    throw Error("来源不匹配");
  }
  return data;
}

export function SerialConsole({ source, hidden,can=false,view }: { source: Source; view?:string; hidden: boolean;can?:boolean }) {
  const [tracks,setTracks]=useState<Record<string,Track>>({});
  const report=useCallback((id:string,track?:Track)=>setTracks(all=>{
    const next={...all};
    if (track) next[id]=track;
    else delete next[id];
    return next;
  }),[]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [opened, setOpened] = useState<string[]>([]);
  const [message, show] = useState("正在查询串口采集");
  const [attempt, refresh] = useState(0);
  const { taskId, nodeId, memberId } = source;
  useEffect(() => {
    const request = new AbortController();
    load({ taskId, nodeId, memberId }, "", request.signal).then(data => {
      if (request.signal.aborted) return;
      if (!Array.isArray(data.channels)) throw Error("无效通道");
      setChannels(data.channels);
      setOpened(ids => ids.filter(id => data.channels.some((c: Channel) => c.id === id)));
      show("");
    }).catch(() => {
      if (!request.signal.aborted) { setChannels([]); show("无法读取设备站，请检查本机连接和任务关联。"); }
    });
    return () => request.abort();
  }, [taskId, nodeId, memberId, attempt]);
  function toggle(id: string) {
    setOpened(ids => ids.includes(id) ? ids.filter(value => value !== id) : ids.concat(id));
  }
  const options=channels.filter(c=>(c.kind==="can")===can);
  return <>
  {view==="信号分析" && <Analyzer tracks={Object.values(tracks)} />}
  {(view==="时间轴"||view==="固件") && <Operations key={view} source={source} tracks={Object.values(tracks)} firmware={view==="固件"}/>}
  <section hidden={hidden} className={styles.console} aria-label={can?"CAN 观测":"串口观测"}>
    <div className={styles.tools}>
      {options.map(channel => <button type="button" key={channel.id} aria-pressed={opened.includes(channel.id)}
        title={channel.id} onClick={() => toggle(channel.id)}>{channel.resource} · {channel.baud}</button>)}
      <button type="button" onClick={() => refresh(n => n + 1)}>刷新通道</button>
    </div>
    {!message && !options.length && <p role="status">{can?"当前任务没有运行中的 CAN 采集":"当前任务没有运行中的串口采集"}</p>}
    {message && <p role="status">{message}</p>}
    {channels.filter(channel => opened.includes(channel.id)).map(channel =>
      <div key={channel.id} hidden={!options.includes(channel)}><Stream report={report} source={source} channel={channel} attempt={attempt} /></div>)}
  </section></>;
}

function useStream({ taskId, nodeId, memberId }: Source, { id, resource }: Channel, attempt: number) {
  const last = useRef(0);
  const [rows, update] = useState<Row[]>([]);
  const [stopped, stop] = useState("");
  const [lost, clear] = useState(false);
  const [clockId,setClockId]=useState<string>();
  const [clock, setClock] = useState("");
  useEffect(() => {
    const request = new AbortController();
    let cursor = last.current;
    let timer: number;
    async function receive() {
      try {
        const data = await load({ taskId, nodeId, memberId }, "/" + encodeURIComponent(id) + "/" + cursor, request.signal);
        if (request.signal.aborted) return;
        if (data.id !== id || data.resource !== resource || !Array.isArray(data.rows)
          || !Number.isSafeInteger(data.gap) || data.gap < 0
          || data.rows.some((row:Row,i:number)=>row.seq !== cursor + data.gap + i + 1)
          || data.cursor !== cursor + data.gap + data.rows.length) throw Error("通道已变更");
        setClockId(data.clockId);
        const estimate = data.clock;
        setClock(estimate ? "设备站时差 " + (estimate.offsetMs >= 0 ? "+" : "") + estimate.offsetMs
          + " ± " + estimate.uncertaintyMs + " ms" : "");
        clear(false);
        if (data.rows.length) {
          const next = data.rows.map((row: Row, i: number) => ({ ...row, gap: i ? 0 : data.gap }));
          update(prev => prev.concat(next).slice(-256));
          last.current = cursor = data.cursor;
        }
        if (data.disconnected) { stop(data.error??"disconnected"); return; }
        timer = window.setTimeout(receive, data.rows.length >= 4 ? 10 : 120);
      } catch (error) {
        if (request.signal.aborted) return;
        if (!(error instanceof Interrupted || error instanceof TypeError)) {
          last.current = 0;
          update([]);
        }
        clear(true);
      }
    }
    void receive();
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [taskId, nodeId, memberId, id, resource, attempt]);
  return { rows, stopped, lost, clock,clockId };
}

function Stream({ source, channel, attempt,report }: { source: Source; channel: Channel; attempt: number;
  report:(id:string,track?:Track)=>void }) {
  const { rows, stopped, lost, clock,clockId } = useStream(source, channel, attempt);
  useEffect(()=>{
    report(channel.id,{id:channel.id,resource:channel.resource,clock,clockId,rows,offline:lost||!!stopped});
    return ()=>report(channel.id);
  },[channel.id,channel.resource,rows,report,clock,clockId,lost,stopped]);
  if (lost) return <p role="status">采集已中断或不可访问，请刷新通道。</p>;
  const path = endpoint(source) + "/" + encodeURIComponent(channel.id);
  return <StreamView source={source} channel={channel} path={path} rows={rows} stopped={stopped} clock={clock} />;
}

function StreamView({ channel, rows, stopped, path, source, clock }: {
  channel: Channel; rows: Row[]; stopped: string; path: string; source: Source; clock: string;
}) {
  const selection = useSelection(path);
  const [frozen, freeze] = useState<Row[]>();
  const [filter, search] = useState("");
  const [kind,setKind]=useState("all");
  const can=channel.kind==="can";
  const [hex, format] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const visible = frozen ?? rows;
  const db=visible.at(-1)?.frame?.dbc;
  useEffect(() => {
    if (!frozen && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [visible, frozen]);
  return <section className={styles.channel} aria-label={channel.resource}>
    <div className={styles.tools}>
      <strong>{channel.resource}</strong>
      {clock && <span title="设备站相对本机的估算时差，误差范围按本次往返耗时计算">{clock}</span>}
      {!stopped && <RecordButton path={path} source={source} operation={channel.id} resource={channel.resource} />}
      <button type="button" disabled={selection.busy} onClick={() => {
        selection.reset();
        freeze(frozen ? undefined : rows);
      }}>{frozen ? "继续滚动" : "暂停滚动"}</button>
      {can ? <>
        <select aria-label="帧格式" value={kind} onChange={e=>setKind(e.target.value)}>
          <option value="all">全部格式</option><option value="standard">标准帧</option><option value="extended">扩展帧</option>
        </select>
        <input type="search" aria-label="过滤 CAN 标识符" placeholder="十六进制 ID" value={filter} onChange={e=>search(e.target.value)}/>
      </> : <>
      <button type="button" aria-pressed={hex} onClick={() => format(!hex)}>十六进制</button>
      <input type="search" aria-label="过滤串口记录" placeholder="过滤记录" value={filter} onChange={e => search(e.target.value)} />
      </>}
    </div>
    {stopped && <p role="status">{can?"CAN 停止采集 · "+stopped:"串口已断开，显示最后收到的记录。"}</p>}
    {db && <p title={db.digest}>{db.source} · {db.version || "无版本号"} · SHA-256 {db.digest.slice(0,12)}</p>}
    {selection.controls}
    {frozen && <p>已新增 {rows.filter(row => row.seq > (frozen.at(-1)?.seq ?? 0)).length} 批</p>}
    <div className={styles.rows} ref={list} tabIndex={0}>
      {visible.map((row, i) => {
        const bytes=row.hex.match(/../g)?.join(" ").toUpperCase() ?? "";
        const frame=row.frame;
        const id=frame?.canId.toString(16).toUpperCase();
        const value = frame ? [frame.extended?"扩展":"标准","0x"+id,"DLC "+frame.dlc,frame.rtr?"RTR":bytes,frame.deviceUs+" µs"].join("  ")
          : hex ? bytes : row.text;
        const match = frame ? (kind==="all" || kind===(frame.extended?"extended":"standard"))
          && (!filter || (/^(0x)?[0-9a-f]+$/i.test(filter) && parseInt(filter,16)===frame.canId))
          : value.toLowerCase().includes(filter.toLowerCase());
        const gap = i ? row.gap : row.seq - 1;
        return <div key={row.seq}>
          {gap > 0 && <p>缺失 {gap} 批</p>}
          {match && <div className={styles.line}>
            <button type="button" title={"点击选择起止批次 · 第 " + row.seq + " 批"} aria-label={"选择第 " + row.seq + " 批"}
              aria-pressed={selection.selected(row.seq)} onClick={() => {
                freeze(visible);
                selection.choose(row.seq);
              }}>{(row.timeUs / 1e6).toFixed(3)}</button>
            <code>{value}{frame?.dbc?.signals?.map(s=>
              <span key={s.name}>  {s.name} = {s.value} {s.unit}</span>)}
              {frame?.dbc?.reason && <span>  未解码 · {frame.dbc.reason}</span>}
            </code>
          </div>}
        </div>;
      })}
    </div>
  </section>;
}
