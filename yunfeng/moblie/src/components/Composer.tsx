/* 会话和新建任务共用的模型选择、输入与发送区域
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Plus, Square, SquareTerminal } from "lucide-react";

interface Props {
  value: string;
  onChange: (text: string) => void;
  disabled?: boolean;
  isStreaming?: boolean;
  onSend: (text: string) => Promise<void>;
  onAbort?: () => Promise<void>;
  terminal: () => void;
  children: ReactNode;
}

export function Composer({ value, onChange, disabled, isStreaming, onSend, onAbort, terminal, children }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [more, setMore] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 180) + "px";
  }, [value]);
  const submit = () => {
    if (value.trim() && !disabled && !isStreaming) void onSend(value.trim());
  };
  return <div className="composer">
    <div className="composer-inner">
      <button className="composer-plus" title="更多输入选项" aria-expanded={more}
        onClick={() => setMore(!more)}><Plus size={21} /></button>
      {more && <div className="compose-actions">
        {children}
        <button onClick={() => { setMore(false); terminal(); }}><SquareTerminal size={16} />终端</button>
      </div>}
      <textarea ref={ref} rows={1} placeholder="描述任务…" aria-label="消息"
        value={value} onChange={e => onChange(e.target.value)} disabled={disabled}
        onKeyDown={e => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }} />
      {isStreaming ? <button className="composer-button is-danger" title="停止生成" disabled={disabled}
          onClick={() => void onAbort?.()}><Square size={15} /></button> :
          <button className="composer-button" title="发送" disabled={disabled || !value.trim()}
            onClick={submit}><ArrowUp size={19} /></button>}
    </div>
  </div>;
}
