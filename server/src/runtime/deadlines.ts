// 共享个人流程和外部信号的到期提醒，等待期间释放执行资源。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
const pending = new Map<() => void, number>();
let timer: NodeJS.Timeout | undefined;
let upcoming = Infinity;

/** 只为最近的期限设置计时器，空闲时不扫描。对象自己的快照负责进程重启恢复。 */
export function atDeadline(at: number, wake: () => void) {
  if (!Number.isFinite(at)) throw Error("无效截止时间");
  pending.set(wake, at);
  if (at < upcoming) schedule(at);
  return () => {
    if (pending.delete(wake) && at === upcoming) schedule(nextTime());
  };
}

function nextTime() {
  let earliest = Infinity;
  for (const due of pending.values()) earliest = Math.min(earliest, due);
  return earliest;
}

function schedule(at: number) {
  clearTimeout(timer);
  upcoming = at;
  if (at === Infinity) return;
  timer = setTimeout(expire, Math.min(2_147_483_647, Math.max(0, at - Date.now())));
  timer.unref();
}

function expire() {
  const now = Date.now();
  for (const [wake, at] of pending) {
    if (at > now) continue;
    pending.delete(wake);
    queueMicrotask(wake);
  }
  schedule(nextTime());
}
