/* 配置修复后原会话在下一轮应用新配置，失败不得标记已应用。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { markModelConfigChanged, ModelConfigRefresh } from "../src/model-config-refresh.js";

test("配置变更只在显式应用时刷新，失败可重试且成功不重复刷新", async () => {
  const refresh = new ModelConfigRefresh();
  let reads = 0, applied = 0, fail = true;
  const model = { provider: "example", id: "model" };
  const session = { model, modelRuntime: {
    refresh: async () => { reads++; if (fail) throw new Error("读取失败"); }, getModel: () => model,
  }, setModel: async () => { applied++; } } as unknown as Parameters<ModelConfigRefresh["apply"]>[0];
  await refresh.apply(session); assert.equal(reads, 0);
  markModelConfigChanged(); assert.equal(reads, 0);
  await assert.rejects(refresh.apply(session));
  fail = false; await refresh.apply(session); await refresh.apply(session);
  assert.equal(reads, 2); assert.equal(applied, 1);
});
