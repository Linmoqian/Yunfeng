/* 将 Pi AuthInteraction 桥接为有界、可取消的桌面认证会话，不返回凭据。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import { randomUUID } from "node:crypto";
import type { AuthEvent, AuthInteraction, AuthPrompt, AuthType } from "@earendil-works/pi-ai";

type WithoutSignal<T> = T extends unknown ? Omit<T, "signal"> & { id: string } : never;
export type PromptView = WithoutSignal<AuthPrompt>;
export interface AuthView {
  id: string; provider: string; status: "pending" | "complete" | "cancelled" | "failed";
  prompt?: PromptView; events: AuthEvent[]; error?: string;
}
interface AuthJob {
  type: AuthType;
  view: AuthView; controller: AbortController; timer: ReturnType<typeof setTimeout>;
  answer?: (value: string) => void;
}
type Login = (provider: string, type: AuthType, interaction: AuthInteraction) => Promise<unknown>;

export class ProviderAuthSessions {
  private readonly jobs = new Map<string, AuthJob>();
  constructor(private readonly login: Login, private readonly changed: () => void, private readonly timeout = 600_000) {}

  start(provider: string, type: AuthType): AuthView {
    if (this.jobs.size >= 16 || [...this.jobs.values()].some((job) => job.view.provider === provider && job.view.status === "pending")) throw new Error("已有认证正在进行，请先完成或取消。");
    const id = randomUUID(), controller = new AbortController();
    const job: AuthJob = { type, view: { id, provider, status: "pending", events: [] }, controller,
      timer: setTimeout(() => this.cancel(id), this.timeout) };
    job.timer.unref(); this.jobs.set(id, job);
    void this.run(job, type);
    return this.get(id);
  }

  private async run(job: AuthJob, type: AuthType): Promise<void> {
    try {
      await this.login(job.view.provider, type, {
        signal: job.controller.signal,
        prompt: (prompt) => this.prompt(job, prompt),
        notify: (event) => { if (!job.controller.signal.aborted) job.view.events = [...job.view.events.slice(-7), event]; },
      });
      if (!job.controller.signal.aborted) { job.view.status = "complete"; this.changed(); }
    } catch {
      job.view.status = job.controller.signal.aborted ? "cancelled" : "failed";
      if (job.view.status === "failed") job.view.error = "认证未完成，请检查输入、供应商网络及 SDK 登录要求后重试。";
    } finally {
      delete job.view.prompt; delete job.answer;
      clearTimeout(job.timer);
      job.timer = setTimeout(() => this.jobs.delete(job.view.id), 60_000); job.timer.unref();
    }
  }

  private prompt(job: AuthJob, prompt: AuthPrompt): Promise<string> {
    return new Promise((resolve, reject) => {
      const { signal, ...view } = prompt;
      const id = randomUUID();
      const cleanup = () => {
        job.controller.signal.removeEventListener("abort", abort); signal?.removeEventListener("abort", abort);
        if (job.view.prompt?.id === id) { delete job.view.prompt; delete job.answer; }
      };
      const abort = () => { cleanup(); reject(new Error("认证已取消")); };
      if (signal?.aborted || job.controller.signal.aborted) { abort(); return; }
      job.view.prompt = { ...view, id };
      job.answer = (value) => { cleanup(); resolve(value); };
      job.controller.signal.addEventListener("abort", abort, { once: true });
      signal?.addEventListener("abort", abort, { once: true });
    });
  }

  get(id: string): AuthView {
    const job = this.jobs.get(id);
    if (!job) throw new Error("认证会话已过期，请重新开始。");
    return structuredClone(job.view);
  }

  answer(id: string, promptId: string, value: string): AuthView {
    const job = this.jobs.get(id), prompt = job?.view.prompt;
    if (!job || job.view.status !== "pending" || !prompt || prompt.id !== promptId || !job.answer) throw new Error("认证步骤已更新，请重新读取。");
    // coding-agent 会把 ! 前缀的持久化密钥解释为命令；界面认证不授予执行命令的能力。
    if (job.type === "api_key" && value.trimStart().startsWith("!")) throw new Error("此处不支持命令形式的凭据。");
    if (prompt.type === "select" && !prompt.options.some((option) => option.id === value)) throw new Error("请选择有效的认证选项。");
    job.answer(value);
    return this.get(id);
  }

  cancel(id: string): AuthView {
    const job = this.jobs.get(id);
    if (job?.view.status === "pending") {
      job.view.status = "cancelled"; job.controller.abort(); delete job.view.prompt; delete job.answer;
    }
    return this.get(id);
  }
}
