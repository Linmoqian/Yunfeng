// 为执行单元分配有限并发槽，排队期间可取消，空闲时无需轮询。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian

export class QueueFull extends Error {}
export type Priority = 1 | 2 | 3 | 4 | 5 | 6;
type Release = () => void;
interface Pending {
  id: string;
  priority: Priority;
  entered: number;
  start(): void;
}

export class Scheduler {
  private dispatches = 0;
  private readonly active = new Set<string>();
  private readonly waiting = new Map<string, Pending>();

  /** 交互式请求只占即时可用的槽，调用方在 finally 中归还。 */
  claim(id: string): Release | undefined {
    if (this.active.size >= 4 || this.active.has(id) || this.waiting.has(id)) return;
    this.active.add(id);
    return () => { if (this.active.delete(id)) this.next()?.start(); };
  }

  async run(id: string, priority: Priority, signal: AbortSignal, work: () => Promise<void>, queued: () => void): Promise<void> {
    if (signal.aborted) return;
    const release = this.claim(id) ?? await this.enqueue(id, priority, signal, queued);
    if (!release) return;
    try {
      if (!signal.aborted) await work();
    } finally { release(); }
  }

  private next() {
    // 同分保留入队顺序。按出队次数提升，无需为每个等待任务启动计时器。
    const rank = (item: Pending) => Math.max(1, item.priority - Math.floor((this.dispatches - item.entered) / 4));
    return [...this.waiting.values()].filter(item => !this.active.has(item.id)).sort((a, b) => rank(a) - rank(b))[0];
  }

  private enqueue(id: string, priority: Priority, signal: AbortSignal, queued: () => void) {
    if (this.waiting.has(id)) throw new Error("任务已排队");
    if (this.waiting.size >= 32) throw new QueueFull("执行队列已满，已保留任务，请稍后继续");
    queued();
    if (signal.aborted) return;
    return new Promise<Release | undefined>(resolve => {
      const cancel = () => { this.waiting.delete(id); resolve(undefined); };
      const start = () => {
        signal.removeEventListener("abort", cancel);
        this.waiting.delete(id);
        this.dispatches++;
        resolve(this.claim(id));
      };
      this.waiting.set(id, { id, priority, entered: this.dispatches, start });
      signal.addEventListener("abort", cancel, { once: true });
    });
  }
}
