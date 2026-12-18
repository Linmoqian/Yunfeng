/* 标签栏连续落点、边缘滚动与拖放收尾。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useRef, useState, type DragEvent } from "react";
import type { useWorkspaceTabs } from "./useWorkspaceTabs";

const MIME = "application/yunfeng-tab";
type Marker = { target: string; after: boolean };

function locate(list: HTMLElement, x: number): Marker | undefined {
  let best = Infinity;
  let marker;
  for (const tab of list.querySelectorAll<HTMLElement>("[data-tab-id]")) {
    const rect = tab.getBoundingClientRect();
    if (!rect.width) continue;
    const distance = Math.max(rect.left - x, x - rect.left - rect.width, 0);
    if (distance >= best) continue;
    best = distance;
    marker = { target: tab.dataset.tabId!, after: x >= rect.left + rect.width / 2 };
  }
  return marker;
}

function edgeSpeed(list: HTMLElement, x: number) {
  const { left, right, width } = list.getBoundingClientRect();
  if (!width || list.scrollWidth <= list.clientWidth) return 0;
  const edge = Math.min(48, width / 3);
  const distance = Math.min(x - left, right - x);
  if (distance >= edge) return 0;
  return (x - left < edge ? -1 : 1) * Math.ceil(12 * (1 - Math.max(0, distance) / edge));
}

export function useTabDrag(reorder: ReturnType<typeof useWorkspaceTabs>["reorder"]) {
  const [id, setId] = useState("");
  const [marker, mark] = useState<Marker>();
  const frame = useRef(0);
  const stop = () => cancelAnimationFrame(frame.current);
  useEffect(() => stop, []);

  function preview(list: HTMLElement, x: number) {
    const next = locate(list, x);
    mark(old => old?.target === next?.target && old?.after === next?.after ? old : next);
    const speed = edgeSpeed(list, x);
    if (!speed) return;
    frame.current = requestAnimationFrame(() => {
      const before = list.scrollLeft;
      list.scrollLeft += speed;
      if (before !== list.scrollLeft) preview(list, x);
    });
  }
  function clear() { stop(); mark(undefined); }
  function end() { clear(); setId(""); }
  function over(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    stop();
    preview(event.currentTarget, event.clientX);
  }
  function drop(event: DragEvent<HTMLDivElement>) {
    const source = event.dataTransfer.getData(MIME);
    if (!source) return;
    event.preventDefault();
    event.stopPropagation();
    const point = locate(event.currentTarget, event.clientX);
    if (point) reorder(source, point.target, event.altKey, point.after);
    end();
  }
  function start(event: DragEvent, source: string) {
    event.dataTransfer.setData(MIME, source);
    event.dataTransfer.effectAllowed = "move";
    setId(source);
  }
  function leave(event: DragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) clear();
  }
  return { id, marker: marker?.target === id ? undefined : marker, start, handlers: { onDragOver: over, onDragLeave: leave, onDrop: drop, onDragEnd: end } };
}
