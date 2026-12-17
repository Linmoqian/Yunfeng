/* 保持写作工作台的拖拽高亮稳定，并将合法拖入交给各面板。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { useRef, useState, type DragEvent } from "react";

export function usePaperDrop(accept: (transfer: DataTransfer) => boolean, add: (transfer: DataTransfer) => void) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  function enter(event: DragEvent<HTMLElement>) {
    if (!accept(event.dataTransfer)) return;
    event.preventDefault();
    depth.current += 1;
    setOver(true);
  }
  function overTarget(event: DragEvent<HTMLElement>) {
    if (!accept(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }
  function leave() {
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setOver(false);
  }
  function drop(event: DragEvent<HTMLElement>) {
    depth.current = 0;
    setOver(false);
    if (!accept(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    add(event.dataTransfer);
  }
  return { "data-drag-over": over || undefined, onDragEnter: enter, onDragOver: overTarget, onDragLeave: leave, onDrop: drop };
}
