/* 标题栏内容插槽：页面保留标签状态，顶部宿主只负责布局。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface Slots {
  host: HTMLDivElement | null;
  setHost: (host: HTMLDivElement | null) => void;
  leadingWidth: number;
  setLeadingWidth: (width: number) => void;
}
const Context = createContext<Slots | null>(null);

export function TitleBarSlotsProvider({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [leadingWidth, setLeadingWidth] = useState(260);
  const value = useMemo(() => ({ host, setHost, leadingWidth, setLeadingWidth }), [host, leadingWidth]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useTitleBarSlots() { return useContext(Context); }

export function TitleBarContent({ children, leadingWidth }: { children: ReactNode; leadingWidth: number }) {
  const slots = useTitleBarSlots();
  const setWidth = slots?.setLeadingWidth;
  useLayoutEffect(() => {
    setWidth?.(leadingWidth);
    return () => setWidth?.(260);
  }, [leadingWidth, setWidth]);
  // 独立组件/测试没有标题栏宿主时仍能使用原来的标签控件。
  if (!slots) return children;
  return slots.host ? createPortal(children, slots.host) : null;
}
