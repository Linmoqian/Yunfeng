/* 右侧工作台内切换设备和仪表，保留已打开通道。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import { ArrowLeft, CircuitBoard, PanelsTopLeft } from "lucide-react";
import styles from "./Embedded.module.css";

const columns = [
  { id: "devices", label: "程序与设备", short: "设备", icon: CircuitBoard },
  { id: "content", label: "通道与操作", short: "仪表", icon: PanelsTopLeft },
] as const;
type Column = typeof columns[number]["id"];

export function useColumns() {
  const [collapsed, setCollapsed] = useState<Column>();
  function visible(column: Column) { return collapsed !== column; }
  function toggle(column: Column) {
    setCollapsed(current => current === column ? undefined : current ?? column);
  }
  return { visible, toggle };
}

export function Columns({ layout, close }: { layout: ReturnType<typeof useColumns>; close: () => void }) {
  return <header className={styles.bar}>
    <button type="button" aria-label="返回对话" title="收起嵌入式工作台" onClick={close}><ArrowLeft size={16}/></button>
    <strong>嵌入式工作台</strong>
    <div role="group" aria-label="工作台分栏">
      {columns.map(({ id, label, short, icon: Icon }) => (
        <button type="button" key={id} aria-label={label} title={label} aria-pressed={layout.visible(id)}
          disabled={layout.visible(id) && !layout.visible(id==="devices"?"content":"devices")}
          onClick={() => layout.toggle(id)}><Icon size={16} aria-hidden /><span>{short}</span></button>
      ))}
    </div>
  </header>;
}
