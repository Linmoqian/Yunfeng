/* 记忆插件注册与隔离数据目录，经历只从执行证据产生。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import type { YunfengPlugin } from "../../plugin/types.js";
import { MemoryStore } from "./store.js";
import { MemoryService } from "./service.js";
import { memoryRoutes } from "./routes.js";

declare global {
  var __yfMemoryContext: { store: MemoryStore; service: MemoryService } | undefined;
}

/** 进程内共享单例（仿 task-context）。测试可注入独立 dataDir。 */
export function getMemoryContext(dataDir?: string): { store: MemoryStore; service: MemoryService } {
  if (!globalThis.__yfMemoryContext) {
    const store = new MemoryStore(dataDir ? { dataDir } : {});
    const service = new MemoryService(store);
    globalThis.__yfMemoryContext = { store, service };
  }
  return globalThis.__yfMemoryContext;
}

/** 测试用：重建上下文（独立数据目录）。 */
export function createMemoryContextForDataDir(dataDir: string): { store: MemoryStore; service: MemoryService } {
  const store = new MemoryStore({ dataDir });
  const service = new MemoryService(store);
  return { store, service };
}

export const memoryPlugin: YunfengPlugin = {
  id: "memory",
  enabled: process.env.YUNFENG_DISABLE_MEMORY_PLUGIN !== "1",

  init() {
    getMemoryContext();
  },

  dispose() {
    // 记忆变更均同步落盘，无需额外清理
  },

  routes(registrar) {
    const { service } = getMemoryContext();
    const routes = memoryRoutes(service);
    registrar.get("/memory", routes.list);
    registrar.post("/memory", routes.create);
    registrar.patch("/memory/:id", routes.confirm);
    registrar.delete("/memory/:id", routes.forget);
  },
};
