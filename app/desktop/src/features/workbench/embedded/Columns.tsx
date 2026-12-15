/* 工作台三栏切换与窄屏适配，不卸载任务对话。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, CircuitBoard, MessagesSquare, PanelsTopLeft, RadioTower } from "lucide-react";
import styles from "./Embedded.module.css";

const columns = [
  { id: "devices", label: "程序与设备", icon: CircuitBoard },
  { id: "content", label: "通道与操作", icon: PanelsTopLeft },
  { id: "chat", label: "任务对话", icon: MessagesSquare },
] as const;
type Column = typeof columns[number]["id"];

export function useColumns() {
  const bar = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(1000);
  const [focused, focus] = useState<Column>("content");
  const [panes, setPanes] = useState<Column[]>(["devices", "content", "chat"]);
  const compact = width < 780;
  function visible(column: Column) { return compact ? focused === column : panes.includes(column); }
  function toggle(column: Column) {
    if (compact) { focus(column); return; }
    if (!visible(column)) setPanes([...panes, column]);
    else if (panes.length > 1) setPanes(panes.filter(item => item !== column));
  }
  return { bar, setWidth, visible, toggle };
}

export function Columns({ layout, close }: { layout: ReturnType<typeof useColumns>; close: () => void }) {
  const { bar, setWidth, visible, toggle } = layout;
  useEffect(() => {
    const element = bar.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width) setWidth(entry.contentRect.width); });
    observer.observe(element);
    return () => observer.disconnect();
  }, [bar, setWidth]);
  return <header ref={bar} className={styles.bar}>
    <button type="button" aria-label="返回对话" title="返回对话" onClick={close}><ArrowLeft size={16}/></button>
    <strong><RadioTower size={16} />嵌入式工作台</strong>
    <div role="group" aria-label="工作台分栏">
      {columns.map(({ id, label, icon: Icon }) => (
        <button type="button" key={id} aria-label={label} title={label} aria-pressed={visible(id)} onClick={() => toggle(id)}>
          <Icon size={15} aria-hidden /><span>{label}</span>
        </button>
      ))}
    </div>
  </header>;
}
