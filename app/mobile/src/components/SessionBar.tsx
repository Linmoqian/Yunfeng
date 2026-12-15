/* 会话、看板和团队共用的导航、标题、设备信息与操作区
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import type { ReactNode } from "react";
import { Folder, Menu, MoreHorizontal } from "lucide-react";

interface HeaderInfo {
  title: string;
  computer: string;
  demo: boolean;
  status?: string;
}

interface HeaderProps extends HeaderInfo {
  navigation: ReactNode;
  children: ReactNode;
}

export function WorkspaceHeader({ title, computer, demo, status, navigation, children }: HeaderProps) {
  return <header className="chat-header" data-tauri-drag-region>
    <div className="chat-header-inner">
      {navigation}
      <div className="chat-title">
        <h1>{title}</h1>
        <span>{[demo && "演示数据", computer, status].filter(Boolean).join(" · ")}</span>
      </div>
      <div className="session-tools">{children}</div>
    </div>
  </header>;
}

interface Props extends HeaderInfo {
  open: () => void;
  files: () => void;
  actions?: () => void;
}

export function SessionBar({ open, files, actions, ...info }: Props) {
  return <WorkspaceHeader {...info} navigation={
    <button className="icon-button drawer-toggle" title="打开侧栏" onClick={open}><Menu size={19} /></button>
  }>
    <button className="icon-button" title="文件" onClick={files}><Folder size={18} /></button>
    {actions && <button className="icon-button" title="任务操作" onClick={actions}><MoreHorizontal size={18} /></button>}
  </WorkspaceHeader>;
}
