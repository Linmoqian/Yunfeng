/* 编排 Pi 登录、轮询与取消；过期响应不会恢复已关闭的认证界面。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useRef, useState } from "react";
import { ProviderAuthService, type AuthType, type AuthView } from "../services/providerAuth";
const service = new ProviderAuthService();

export function useProviderLogin(provider: string, onSaved: () => void) {
  const [view, setView] = useState<AuthView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const session = useRef<AuthView>(undefined), epoch = useRef(0), saved = useRef(onSaved);
  saved.current = onSaved;
  const accept = (next: AuthView) => {
    const completed = next.status === "complete" && session.current?.status !== "complete";
    session.current = next; setView(next);
    if (completed) saved.current();
  };
  useEffect(() => () => {
    epoch.current += 1;
    if (session.current?.status === "pending") void service.cancel(session.current.id).catch(() => {});
  }, []);
  useEffect(() => {
    if (!view || view.status !== "pending" || busy || error) return;
    const controller = new AbortController();
    const current = epoch.current;
    const timer = setTimeout(() => {
      void service.get(view.id, controller.signal).then((next) => { if (!controller.signal.aborted && epoch.current === current) accept(next); })
        .catch(() => { if (!controller.signal.aborted && epoch.current === current) setError("认证状态读取失败，请重试或取消登录。"); });
    }, 800);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [view, busy, error]);

  async function start(type: AuthType) {
    const current = ++epoch.current; setBusy(true); setError(undefined);
    try {
      const next = await service.start(provider, type);
      if (epoch.current !== current) { void service.cancel(next.id).catch(() => {}); return; }
      accept(next);
    } catch { if (epoch.current === current) setError("无法开始认证，请检查服务连接后重试。"); }
    finally { if (epoch.current === current) setBusy(false); }
  }
  async function answer(value: string) {
    if (!view?.prompt) return;
    const current = ++epoch.current; setBusy(true); setError(undefined);
    try { const next = await service.answer(view.id, view.prompt.id, value); if (epoch.current === current) accept(next); }
    catch { if (epoch.current === current) setError("提交未完成，请重新读取认证状态后继续。"); }
    finally { if (epoch.current === current) setBusy(false); }
  }
  async function cancel() {
    if (!view) return;
    const current = ++epoch.current; setBusy(true); setError(undefined);
    try { const next = await service.cancel(view.id); if (epoch.current === current) accept(next); }
    catch { if (epoch.current === current) setError("取消未确认，请检查连接；服务端会在十分钟后终止认证。"); }
    finally { if (epoch.current === current) setBusy(false); }
  }
  return { view, busy, error, start, answer, cancel, retry: () => setError(undefined) };
}
