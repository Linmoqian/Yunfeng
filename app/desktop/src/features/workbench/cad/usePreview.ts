/* 管理当前预览的计算、下载链接和资源回收。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useState } from "react";
import type { Result } from "./model";

function link(bytes: Uint8Array, type: string) {
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
}

function preview(result: Result) {
  if ("error" in result) return result;
  return {
    parts: result.parts, warnings: result.warnings,
    png: link(result.png, "image/png"),
    stl: link(result.stl, "model/stl"),
    step: link(result.step, "model/step"),
  };
}

export function usePreview(initial: string) {
  const [request, schedule] = useState<{ source: string } | null>({ source: initial });
  const [result, setResult] = useState<ReturnType<typeof preview>>();
  useEffect(() => {
    if (!request) return;
    let worker: Worker;
    try {
      worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
    } catch {
      setResult({ error: "无法启动建模引擎，请检查浏览器权限。" });
      return;
    }
    const timer = window.setTimeout(() => finish({ error: "建模超过 15 秒，请简化脚本。" }), 15000);
    let active = true;
    let output: ReturnType<typeof preview> | undefined;
    function stop() {
      active = false;
      clearTimeout(timer);
      worker.terminate();
    }
    function finish(value: Result) {
      if (!active) return;
      stop();
      output = preview(value);
      setResult(output);
    }
    worker.onmessage = (event: MessageEvent<Result>) => finish(event.data);
    worker.onerror = () => finish({ error: "建模引擎加载失败，请重试。" });
    worker.postMessage(request.source);
    return () => {
      stop();
      if (output && "png" in output) {
        for (const url of [output.png, output.stl, output.step]) URL.revokeObjectURL(url);
      }
    };
  }, [request]);

  function run(source?: string) {
    setResult(undefined);
    schedule(source ? { source } : null);
  }
  return { result, run, busy: Boolean(request && !result) };
}
