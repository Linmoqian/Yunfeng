/* 选择真实电脑或显式进入演示环境
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { Check, Monitor, X } from "lucide-react";
import { names, type DemoId } from "@/demo/computers";
import type { Tool } from "./Sidebar";

interface Props {
  current: DemoId | null;
  requested?: Tool | "team";
  configured: boolean;
  select: (id: DemoId | null) => void;
  close: () => void;
}
export function ComputerPicker({ current, requested, configured, select, close }: Props) {
  return <div className="action-sheet-backdrop" onClick={close}>
    <section className="action-sheet pc-picker" role="dialog" aria-label="选择电脑"
      onClick={e => e.stopPropagation()}>
      <header className="action-sheet-header">
        <strong>{requested ? "切换到演示电脑" : "选择电脑"}</strong>
        <button title="关闭" className="icon-button" onClick={close}><X size={18} /></button>
      </header>
      {requested ? <p>{requested === "team" ? "团队" : requested === "files" ? "文件" : "终端"}仅供演示。选择下方电脑后切换，不会操作真实电脑。</p> :
        <button onClick={() => select(null)}><Monitor size={19} />
          {configured ? "我的电脑" : "连接电脑"}{!current && <Check size={16} />}</button>}
      {(["office", "studio"] as const).map(id => <button key={id} onClick={() => select(id)}>
        <Monitor size={19} />{names[id]}<small>演示数据</small>{current === id && <Check size={16} />}
      </button>)}
    </section>
  </div>;
}
