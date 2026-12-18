/* 配置保存后在下一轮空闲会话重新加载供应商，避免修改运行中的模型。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import type { AgentSession } from "./agent/sdk.js";
let revision = 0;
export function markModelConfigChanged(): void { revision += 1; }

export class ModelConfigRefresh {
  private applied = revision;
  async apply(session: Pick<AgentSession, "model" | "modelRuntime" | "setModel">): Promise<void> {
    const next = revision;
    if (this.applied === next) return;
    const selected = session.model;
    await session.modelRuntime.refresh({ allowNetwork: false });
    if (selected) {
      const model = session.modelRuntime.getModel(selected.provider, selected.id);
      if (!model) throw new Error("配置更新后当前模型不可用，请重新选择模型。");
      await session.setModel(model);
    }
    this.applied = next;
  }
}
