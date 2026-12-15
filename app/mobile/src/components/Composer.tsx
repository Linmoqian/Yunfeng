/* 会话和新建任务共用的模型选择、输入与发送区域
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ArrowUp, Square } from "lucide-react";

interface Props {
  value: string;
  onChange: (text: string) => void;
  disabled?: boolean;
  isStreaming?: boolean;
  onSend: (text: string) => Promise<void>;
  onAbort?: () => Promise<void>;
  children: ReactNode;
}

export function Composer({ value, onChange, disabled, isStreaming, onSend, onAbort, children }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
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
      <textarea ref={ref} rows={1} placeholder="向 Agent 发送指令…" aria-label="消息"
        value={value} onChange={e => onChange(e.target.value)} disabled={disabled}
        onKeyDown={e => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }} />
      <div className="compose-actions">
        {children}
        {isStreaming ? <button className="composer-button is-danger" title="停止生成"
          onClick={() => void onAbort?.()}><Square size={15} /></button> :
          <button className="composer-button" title="发送" disabled={disabled || !value.trim()}
            onClick={submit}><ArrowUp size={19} /></button>}
      </div>
    </div>
  </div>;
}
