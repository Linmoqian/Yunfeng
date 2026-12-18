/* 分栏调宽、吸附与停靠偏好；取消手势时恢复原宽度。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { DEFAULT_LAYOUT, WORKSPACE_LAYOUT_STORAGE_KEY, fitWorkspaceLayout, normalizePanelWidth, readWorkspaceLayout, snapPanelWidth, type PanelId, type WorkspaceLayout } from "../workspaceLayout";

function useDrawer(route?: string) {
  const [narrow, setNarrow] = useState(window.innerWidth <= 655);
  const [drawer, showDrawer] = useState<PanelId | null>(null);
  const navigation = useRef<HTMLButtonElement>(null);
  const workbench = useRef<HTMLButtonElement>(null);
  const dismiss = useCallback(() => {
    showDrawer(null);
    if (drawer) (drawer === "navigation" ? navigation : workbench).current?.focus();
  }, [drawer]);
  useEffect(() => {
    const resize = () => setNarrow(window.innerWidth <= 655);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  useEffect(() => showDrawer(null), [route, narrow]);
  useEffect(() => {
    if (!drawer) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const dialogs = document.querySelectorAll('[aria-modal="true"], dialog[open]');
      if (Array.from(dialogs).some(dialog => dialog.getClientRects().length > 0)) return;
      dismiss();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [drawer, dismiss]);
  return { narrow, drawer, showDrawer, dismiss, navigation, workbench };
}

export function useWorkspaceLayout(route?: string) {
  const overlay = useDrawer(route);
  const [dropSide, setDropSide] = useState<"left" | "right" | null>(null);
  const [layout, setLayout] = useState(readWorkspaceLayout);
  const [resizing, setResizing] = useState<PanelId | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState(window.innerWidth);
  const renderedLayout = resizing ? layout : fitWorkspaceLayout(layout, viewport);
  const drag = useRef<{ panel: PanelId; x: number; width: number; original: WorkspaceLayout; left: boolean; latest: number } | null>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const observer = new ResizeObserver(() => setViewport(root.clientWidth));
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!resizing) localStorage.setItem(WORKSPACE_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  }, [layout, resizing]);
  function maximum(panel: PanelId): number {
    const other = panel === "navigation" ? "workbench" : "navigation";
    return Math.max(64, (rootRef.current?.clientWidth ?? 1280) - 324 - (layout[`${other}Open`] ? renderedLayout[other] : 0));
  }
  function resize(panel: PanelId, width: number, snap = false) {
    const bounded = Math.min(maximum(panel), normalizePanelWidth(panel, width));
    setLayout((current) => ({ ...current, [panel]: snap ? snapPanelWidth(panel, bounded) : bounded }));
  }
  function begin(event: PointerEvent<HTMLElement>, panel: PanelId, left: boolean) {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { panel, x: event.clientX, width: renderedLayout[panel], latest: renderedLayout[panel], original: layout, left };
    setLayout((current) => ({ ...current, navigation: renderedLayout.navigation, workbench: renderedLayout.workbench }));
    setResizing(panel);
  }
  function move(event: PointerEvent<HTMLElement>) {
    if (!drag.current) return;
    const { panel, width, x, left } = drag.current;
    drag.current.latest = Math.min(maximum(panel), normalizePanelWidth(panel, width + (event.clientX - x) * (left ? 1 : -1)));
    resize(panel, drag.current.latest);
  }
  function finish(event: PointerEvent<HTMLElement>, cancel = false) {
    if (!drag.current) return;
    const { panel, original, latest } = drag.current;
    drag.current = null;
    if (cancel) setLayout(original);
    else resize(panel, latest, true);
    setResizing(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  return {
    ...overlay, dropSide, setDropSide, rootRef, layout: overlay.narrow ? {
      ...layout, navigationOpen: overlay.drawer === "navigation", workbenchOpen: overlay.drawer === "workbench",
    } : layout, renderedLayout: overlay.narrow ? { ...DEFAULT_LAYOUT, reversed: layout.reversed, navigationOpen: false, workbenchOpen: false } : renderedLayout, resizing, setLayout, resize, begin, move, finish,
    reset: () => setLayout({ ...DEFAULT_LAYOUT }),
    toggle: (panel: PanelId) => {
      if (overlay.narrow) return overlay.drawer === panel ? overlay.dismiss() : overlay.showDrawer(panel);
      setLayout((current) => ({ ...current, [`${panel}Open`]: !current[`${panel}Open`] }));
    },
    swap: () => setLayout((current) => ({ ...current, reversed: !current.reversed })),
  };
}
