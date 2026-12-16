/* 以毫米构建独立场景并生成四视图和交换文件。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import type { ScultaEngine } from "sculta-3d";

export const sample = `plate = box(80,50,6)
  | cut(cyl(10,10))
  | cut(cyl(3,10), at=[
    (-32,-17,0), (32,-17,0),
    (-32,17,0), (32,17,0)])`;

export function build(engine: ScultaEngine, source: string) {
  const session = engine.createSession();
  try {
    const report = session.eval(source, { unit: "mm", strict: true });
    if (!report.ok || report.boolean_approximate) throw new Error(report.text);
    if (!Object.keys(report.parts).length) throw new Error("请为零件命名，例如 plate = box(80,50,6)");
    return {
      parts: report.parts, warnings: report.warnings,
      png: session.exportScenePngBytes(960, "quad"),
      stl: session.exportSceneBytes("stl"),
      step: session.exportSceneBytes("step"),
    };
  } finally {
    session.free();
  }
}

export type Result = ReturnType<typeof build> | { error: string };
