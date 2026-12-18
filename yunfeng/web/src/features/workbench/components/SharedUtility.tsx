/* 资源只共享名称与大小，分类由扩展名推导，搜索留在当前窗口。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { Button, Input } from "antd";
import { FileText, Image, ChartColumn, Film, Plus, Search, X, ShieldCheck, Files } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useSharedComponent } from "../hooks/useSharedComponent";
import type { SharedComponentId } from "../services/componentSharing";
import styles from "./Resources.module.css";
import { PaperWriting } from "./PaperWriting";

const types = [
  { view: "图片", icon: Image, pattern: /\.(png|jpe?g|gif|svg|bmp|webp|avif|heic|tiff?)$/i },
  { view: "视频", icon: Film, pattern: /\.(mp4|webm|mov|mkv|avi|m4v|mpeg|mpg)$/i },
  { view: "结果", icon: ChartColumn, pattern: /\.(csv|tsv|jsonl?|xlsx?|parquet|log|out)$/i },
];
const tabs = [{ view: "文件", icon: Files }, ...types];
const category = (name: string) => types.find(type => type.pattern.test(name));
function sizeText(bytes: number) {
  const power = Math.min(5, Math.floor(Math.log2(Math.max(bytes, 1)) / 10));
  return (bytes / 1024 ** power).toFixed(power ? 1 : 0) + " " + ["B","KB","MB","GB","TB","PB"][power];
}

function FolderArt() {
  return <svg className={styles.folder} viewBox="0 0 200 144" aria-hidden="true">
    <path fill="#5398d3" d="M28 42q0-10 10-10h38l14 12h72q10 0 10 10v64H28Z" />
    <g className={styles.photo}>
      <rect x="44" y="22" width="74" height="81" rx="7" fill="white" stroke="#c8dceb"/>
      <rect x="50" y="28" width="62" height="48" rx="4" fill="#d9eef8"/>
      <circle cx="65" cy="41" r="6" fill="#efb653"/>
      <path fill="#62a89f" d="M50 67l18-15 12 10 16-16 16 15v15H50Z"/>
    </g>
    <g className={styles.report}>
      <rect x="92" y="18" width="65" height="90" rx="6" fill="white" stroke="#c8dceb"/>
      <path stroke="#9ebbd4" strokeWidth="4" strokeLinecap="round" d="M104 31h26m-26 10h40"/>
      <path stroke="#629cdc" strokeWidth="7" d="M108 69V57m12 12V51m12 18V56m12 13V47"/>
    </g>
    <path className={styles.front} fill="#98cff7" stroke="#78b9eb" d="M22 70q-2-9 8-9h48l13 9h79q10 0 8 10l-9 43q-1 7-10 7H41q-9 0-10-8Z"/>
    <path fill="none" stroke="white" strokeWidth="4" strokeLinecap="round" d="M89 99h22m-11-11v22"/>
  </svg>;
}

function Empty({ view, search, clear, choose, ready }: {
  view: string; search: boolean; clear: () => void; choose: () => void; ready: boolean;
}) {
  if (search) return <div className={styles.empty}><Search size={32} /><strong>没有匹配的资源</strong>
    <Button onClick={clear}>清空搜索</Button></div>;
  return <button className={styles.empty} type="button" disabled={!ready} onClick={choose}>
    <FolderArt />
    <strong>将{view}拖到这里</strong>
    <span>{view === "结果" ? "按扩展名识别 CSV、JSON、Excel 等数据文件" : "或点击选择本机文件，支持多选"}</span>
  </button>;
}

function Resources({ actions }: { actions?: ReactNode }) {
  const shared = useSharedComponent("resources");
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [drag, setDrag] = useState(false);
  const [notice, setNotice] = useState("");
  const { view, files } = shared.value;
  const term = query.trim().toLowerCase();
  const rows = files.map((file, index) => ({ ...file, index, type: category(file.name) }));
  const matches = rows.filter(row => row.name.toLowerCase().includes(term));
  const inView = (key: string) => matches.filter(row => key === "文件" || row.type?.view === key);
  const shown = inView(view);
  const choose = () => input.current?.click();
  function add(list: FileList | null) {
    setDrag(false);
    if (!list?.length || !shared.ready) return;
    if (files.length + list.length > 200) return setNotice("清单最多容纳 200 项，请减少选择的文件。");
    const added = Array.from(list, ({ name, size }) => ({ name, size }));
    const keepView = added.every(file => category(file.name)?.view === view);
    shared.update({ files: [...files, ...added], view: keepView ? view : "文件" });
    setNotice("");
    setQuery("");
  }
  return <section className={styles.library} aria-label="资源清单" data-drag={drag}
    onDragOver={event => { event.preventDefault(); setDrag(true); }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrag(false); }}
    onDrop={event => { event.preventDefault(); add(event.dataTransfer.files); }}>
    <div className={styles.header}>
      <h1>资源</h1>
      <Input className={styles.search} allowClear prefix={<Search size={15} />} aria-label="搜索资源"
        placeholder="搜索文件名" value={query} onChange={event => setQuery(event.target.value)} />
      {actions}
      <Button type="primary" disabled={!shared.ready} icon={<Plus size={16} />} onClick={choose}>添加文件</Button>
      <input hidden type="file" multiple ref={input} onChange={event => { add(event.target.files); event.target.value = ""; }} />
    </div>
    <div className={styles.tabs} data-agent-target="view" role="group" aria-label="资源分类">
      {tabs.map(({ view: key, icon: Icon }) => {
        const label = key === "文件" ? "全部" : key;
        return <button key={key} type="button" aria-label={label} aria-pressed={view === key} disabled={!shared.ready}
          onClick={() => shared.update({ view: key })}><Icon size={16}/>{label}<span>{inView(key).length}</span></button>;
      })}
    </div>
    {notice && <p role="alert">{notice}</p>}
    {shared.error && <p role="alert">{shared.error}<Button onClick={shared.retry}>重试同步</Button></p>}
    <div className={styles.body} data-agent-target="files">
      {shown.map(({ name, size, index, type }) => {
        const Icon = type?.icon ?? FileText;
        return <div key={index + name} className={styles.row}>
          <Icon size={20} /><span title={name}>{name}</span><small>{sizeText(size)}</small>
          <Button type="text" title="从清单移除" aria-label={"移除" + name} icon={<X size={16} />}
            disabled={!shared.ready} onClick={() => { shared.update({ files: files.filter((_, i) => i !== index) }); setNotice(""); }} />
        </div>;
      })}
      {!shown.length && <Empty search={!!term} view={view} clear={() => setQuery("")} choose={choose} ready={shared.ready} />}
    </div>
    <footer><ShieldCheck size={15}/>仅记录名称和大小，不上传内容<span>{files.length} / 200</span></footer>
  </section>;
}

export function SharedUtility({ component, actions }: { component: SharedComponentId; actions?: ReactNode }) {
  return component === "writing" ? <PaperWriting /> : <Resources actions={actions} />;
}
