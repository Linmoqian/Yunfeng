/* 顶部标题栏容纳工作区标签；窗口拖拽区与交互控件分离。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */

import { Copy, Minus, Square, X } from "lucide-react";

import { useWindowControls } from "./useWindowControls";
import { useTitleBarSlots } from "./TitleBarSlots";
import mapleMark from "@yunfeng/ui/assets/maple-mark.png";
import styles from "./TitleBar.module.css";

export function TitleBar() {
  const slots = useTitleBarSlots();
  const { isDesktop, platform, error, isFocused, isMaximized, minimize, toggleMaximize, close } = useWindowControls();

  return (
    <header className={styles.titlebar} data-platform={platform} data-inactive={isFocused ? undefined : "true"} aria-label="桌面标题栏">
      <div className={styles.brand} data-compact={(slots?.leadingWidth ?? 260) < 116 || undefined} style={{ width: Math.max(platform === "macos" ? 112 : 44, slots?.leadingWidth ?? 260) }}>
      {platform === "macos" && <div className={styles.nativeControlsSpace} />}
      <div className={styles.dragRegion} data-tauri-drag-region>
        <img src={mapleMark} className={styles.logo} alt="" aria-hidden="true" draggable="false" />
        <span className={styles.titleText}>云枫</span>
      </div>
      </div>
      <div className={styles.tabsHost} ref={slots?.setHost} />
      <div className={styles.dragSpacer} data-tauri-drag-region aria-hidden="true" />
      {error && <span className={styles.error} role="alert">{error}</span>}
      {isDesktop && platform !== "macos" && <div className={styles.windowControls}>
        <button type="button" onClick={minimize} aria-label="最小化窗口" title="最小化"><Minus size={15} /></button>
        <button type="button" onClick={toggleMaximize} aria-label={isMaximized ? "还原窗口" : "最大化窗口"} title={isMaximized ? "还原" : "最大化"}>{isMaximized ? <Copy size={13} /> : <Square size={13} />}</button>
        <button type="button" className={styles.close} onClick={close} aria-label="关闭窗口" title="关闭"><X size={16} /></button>
      </div>}
    </header>
  );
}
