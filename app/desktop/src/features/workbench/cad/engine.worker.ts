/* 在可终止的浏览器任务中运行 Sculta，避免模型计算阻塞对话。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { loadSculta } from "sculta-3d/edge";
import wasm from "sculta-3d/sculta.wasm?url";
import { build } from "./model";

self.onmessage = async ({ data }: MessageEvent<unknown>) => {
  try {
    if (typeof data !== "string" || data.length > 32000) throw new Error("脚本须在 32000 字以内");
    const result = build(await loadSculta(wasm), data);
    self.postMessage(result, { transfer: [result.png.buffer, result.stl.buffer, result.step.buffer] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
