/* 由前端页面处理返回，避免离开详情时退出工作区
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useRef } from "react";

export function useBack(back: (() => void) | undefined) {
  const latest = useRef(back);
  latest.current = back;
  const active = Boolean(back);
  useEffect(() => {
    if (!active) return;
    const push = () => history.pushState({ mobileLayer: true }, "");
    if (!history.state?.mobileLayer) push();
    const pop = () => {
      latest.current?.();
      if (latest.current) push();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) latest.current?.();
    };
    window.addEventListener("popstate", pop);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("popstate", pop);
      window.removeEventListener("keydown", key);
      if (history.state?.mobileLayer) history.back();
    };
  }, [active]);
}
