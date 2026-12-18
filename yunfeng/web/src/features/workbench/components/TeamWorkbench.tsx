/* 团队公告、协作链接和本机文件清单，公告与链接由节点确认。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { Button, Input, Modal, Tabs } from "antd";
import { ArrowLeftRight, FileText, Files, Link2, Megaphone, Plus, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { TeamWorkspace } from "../hooks/useTeamWorkspace";
import styles from "./UtilityPanels.module.css";
import shell from "./WorkspaceShell.module.css";
import team from "./TeamWorkspace.module.css";
import { TeamNoticeBoard } from "./TeamNoticeBoard";

type Props = { state: TeamWorkspace };

function LinkDialog({ state, close }: Props & { close: () => void }) {
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const id = useId();
  async function save() {
    if (saving || state.busy || state.canEditBoard === false) return;
    const address = url.trim();
    if (!/^https?:\/\//i.test(address) || !URL.canParse(address)) {
      setError("请输入完整的 HTTP 或 HTTPS 地址");
      return;
    }
    setSaving(true);
    try {
      const saved = await state.saveBoard(state.board, [...state.links, { title: title.trim() || address, url: address }]);
      if (saved) return close();
    } finally { setSaving(false); }
    setError("链接未保存，请检查团队连接后重试。");
  }
  return <Modal open centered title="添加协作链接" width={420} onCancel={close} closable={!saving}
    keyboard={!saving} mask={{ closable: !saving }} footer={null}>
    <form className={team.dialog} onSubmit={event => { event.preventDefault(); void save(); }}>
      <label>链接标题<Input autoFocus aria-label="链接标题" placeholder="可选，默认显示网址" disabled={saving}
        value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label>链接地址<Input aria-label="链接地址" prefix={<Link2 size={15} />} placeholder="https://" disabled={saving}
        aria-describedby={id} status={error ? "error" : undefined} value={url}
        onChange={event => { setUrl(event.target.value); setError(""); }} /></label>
      <div id={id}>{error && <p role="alert" className={team.saveError}>{error}</p>}</div>
      <div className={team.actions}><Button type="text" disabled={saving} onClick={close}>取消</Button>
        <Button type="primary" htmlType="submit" loading={saving} disabled={state.busy}>保存链接</Button></div>
    </form>
  </Modal>;
}

function Links({ state }: Props) {
  const [adding, setAdding] = useState(false);
  const locked = !state.team || state.busy || state.canEditBoard === false;
  return <>
    <div className={team.listHeading}><Link2 size={15} /><strong>协作链接</strong>
      <Button type="text" size="small" disabled={locked || state.links.length >= 16}
        title="添加协作链接" aria-label="添加协作链接" onClick={() => setAdding(true)} icon={<Plus size={16} />} />
    </div>
    {!state.links.length && <p className={team.hint}>{state.team ? "暂无协作链接" : "加入团队后可查看共享链接。"}</p>}
    {state.links.map((link, index) => <div className={team.listRow} key={link.url + index}>
      <a href={link.url} target="_blank" rel="noreferrer" title={link.url}>{link.title}</a>
      <Button type="text" size="small" title="移除链接" aria-label={"移除链接 " + link.title} icon={<X size={14} />}
        disabled={locked} onClick={() => void state.saveBoard(state.board, state.links.filter((_, i) => i !== index))} />
    </div>)}
    {adding && <LinkDialog state={state} close={() => setAdding(false)} />}
  </>;
}

function LocalFiles({ state }: Props) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <Button block icon={<Plus size={15} />} disabled={!state.team} onClick={() => input.current?.click()}>添加本机文件</Button>
    <input hidden ref={input} type="file" multiple onChange={event => {
      const files = Array.from(event.target.files ?? [], ({ name, size }) => ({ name, size }));
      state.setFiles(current => [...current, ...files]);
      event.target.value = "";
    }} />
    <p className={team.hint}>清单仅在本机显示，不会上传或发送给成员。</p>
    {state.files.map((file, index) => <div className={team.listRow} key={file.name + index}>
      <FileText size={15} /><span title={file.name}>{file.name}</span><small>{(file.size / 1024).toFixed(1)} KB</small>
      <Button type="text" size="small" title="从清单移除" aria-label={"移除文件 " + file.name}
        icon={<X size={14} />} onClick={() => state.setFiles(current => current.filter((_, i) => i !== index))} />
    </div>)}
  </>;
}

export function TeamWorkbench({ state }: Props) {
  const key = state.team?.id ?? "empty";
  return <div className={`${styles.pane} ${team.workbench}`}><Tabs defaultActiveKey="board" size="small" items={[
    { key: "board", label: <span><Megaphone size={14} /> 公告</span>, children: <>
      <TeamNoticeBoard key={key} state={state} /><Links key={"links-" + key} state={state} />
    </> },
    { key: "files", label: <span><Files size={14} /> 文件</span>, children: <LocalFiles state={state} /> },
    { key: "transfers", label: <span><ArrowLeftRight size={14} /> 传输</span>, children:
      <div className={shell.empty}><ArrowLeftRight size={24} /><p>暂无传输任务</p></div> },
  ]} /></div>;
}
