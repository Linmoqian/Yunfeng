/* 对话页左侧菜单、会话标题与设备信息、文件和操作胶囊
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { Folder, Menu, MoreHorizontal } from "lucide-react";

interface Props {
  title: string;
  computer: string;
  demo: boolean;
  status?: string;
  open: () => void;
  files: () => void;
  actions?: () => void;
}

export function SessionBar({ title, computer, demo, status, open, files, actions }: Props) {
  return <header className="chat-header" data-tauri-drag-region>
    <div className="chat-header-inner">
      <button className="icon-button drawer-toggle" title="打开侧栏" onClick={open}><Menu size={19} /></button>
      <div className="chat-title">
        <strong>{title}</strong>
        <span>{[demo && "演示数据", computer, status].filter(Boolean).join(" · ")}</span>
      </div>
      <div className="session-tools">
        <button className="icon-button" title="文件" onClick={files}><Folder size={18} /></button>
        {actions && <button className="icon-button" title="任务操作" onClick={actions}><MoreHorizontal size={18} /></button>}
      </div>
    </div>
  </header>;
}
