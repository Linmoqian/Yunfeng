/* 验证 Sculta 实际几何及工作台的对话边界。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { expect, it } from "vitest";
import { loadSculta } from "sculta-3d";
import { build, sample } from "../src/features/workbench/cad/model";

it("用毫米构建五孔板并导出完整场景", async () => {
  const engine = await loadSculta();
  const result = build(engine, sample);
  expect(result.parts.plate).toMatchObject({ size: [80, 50, expect.closeTo(6, 8)], watertight: true, genus: 5 });
  expect([...result.png.slice(0, 4)]).toEqual([137, 80, 78, 71]);
  expect(new TextDecoder().decode(result.step.slice(0, 13))).toContain("ISO-10303-21");
  expect(result.stl.length).toBeGreaterThan(84);
  expect(() => build(engine, "plate = broken(")).toThrow();
  expect(Object.keys(build(engine, "pin = cyl(3,8)").parts)).toEqual(["pin"]);
});
