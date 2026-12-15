/* 手机边缘滑动揭开项目侧栏，平板并排展示同一工作区
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useRef, type ReactNode, type TouchEvent } from "react";

interface Props {
  covered: boolean;
  open: boolean;
  narrow: boolean;
  change: (value: boolean) => void;
  home: ReactNode;
  children: ReactNode;
}

export function AppShell({ covered, home, open, narrow, change, children }: Props) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const shell = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const begin = (e: TouchEvent) => {
    const touch = e.touches[0];
    start.current = narrow && e.touches.length === 1 && (open || touch.clientX <= 28)
      ? { x: touch.clientX, y: touch.clientY } : null;
  };
  const finish = (e?: TouchEvent) => {
    const root = shell.current;
    if (root) {
      root.style.removeProperty("--slide");
      root.classList.remove("dragging");
    }
    if (start.current && e) {
      const dx = e.changedTouches[0].clientX - start.current.x;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.changedTouches[0].clientY - start.current.y)) {
        change(dx > 0);
      }
    }
    start.current = null;
  };
  const move = (e: TouchEvent) => {
    if (!start.current || !shell.current || !drawer.current) return;
    const dx = e.touches[0].clientX - start.current.x;
    const dy = e.touches[0].clientY - start.current.y;
    if (e.touches.length !== 1 || Math.abs(dy) > Math.abs(dx)) return finish();
    if (Math.abs(dx) < 6) return;
    const width = drawer.current.offsetWidth;
    const position = Math.max(0, Math.min(width, dx + (open ? width : 0)));
    shell.current.classList.add("dragging");
    shell.current.style.setProperty("--slide", position + "px");
  };
  return <div className={"app-shell workspace" + (open ? " revealed" : "")} ref={shell} inert={covered} aria-hidden={covered}
    onTouchStart={begin} onTouchMove={move} onTouchEnd={finish} onTouchCancel={() => finish()}>
    <div className="drawer-base" ref={drawer} inert={narrow && !open}>{home}</div>
    <div className="session-surface">
      <main className="main-content" inert={narrow && open}>{children}</main>
      {narrow && !open && <div className="swipe-edge" aria-hidden="true" />}
      {narrow && open && <button className="drawer-dismiss" title="收起侧栏" onClick={() => change(false)} />}
    </div>
  </div>;
}
