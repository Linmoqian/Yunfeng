/* 保留应用的菜单、滚动和受控文件拖放行为。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */

import { useEffect } from "react";

export function useAppBehavior(): void {
  useEffect(() => {
    // 禁用默认右键菜单：产品交互由自定义菜单栏/操作承载。
    const preventContextMenu = (event: MouseEvent) => event.preventDefault();
    window.addEventListener("contextmenu", preventContextMenu);
    return () => window.removeEventListener("contextmenu", preventContextMenu);
  }, []);

  useEffect(() => {
    // WebView2 交还文件拖放后，只有组件的有效投放区能接收文件。
    const keepWorkspace = (event: DragEvent) => {
      if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      if (event.type === "dragover") event.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", keepWorkspace);
    window.addEventListener("drop", keepWorkspace);
    return () => {
      window.removeEventListener("dragover", keepWorkspace);
      window.removeEventListener("drop", keepWorkspace);
    };
  }, []);

  useEffect(() => {
    // 隐藏视觉滚动条但保留滚动能力：全局样式在 global.css 中以
    // :-webkit-scrollbar { display: none } 实现，此处只需确保 html 可滚动。
    document.documentElement.style.scrollbarWidth = "none";
    document.body.style.scrollbarWidth = "none";
  }, []);
}
