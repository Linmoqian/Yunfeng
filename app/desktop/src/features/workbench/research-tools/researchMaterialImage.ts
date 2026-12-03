/* 把实际指标和科研目标树的当前快照画成可收纳的论文图片。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import type { ResearchVisual } from "./researchMaterials";

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number) {
  let shortened = text;
  while (shortened.length > 1 && ctx.measureText(shortened).width > maxWidth - 12) shortened = shortened.slice(0, -1);
  ctx.fillText(shortened.length < text.length ? `${shortened}…` : shortened, x, y, maxWidth);
}

function metrics(ctx: CanvasRenderingContext2D, visual: Extract<ResearchVisual, { kind: "metrics" }>) {
  const min = Math.min(0, ...visual.items.map(({ value }) => value));
  const max = Math.max(0, ...visual.items.map(({ value }) => value));
  const x = (value: number) => 276 + ((value - min) / (max - min || 1)) * 385;
  ctx.fillStyle = "#536173";
  ctx.fillText(visual.unit, 276, 71);
  ctx.strokeStyle = "#a7adbb";
  ctx.beginPath(); ctx.moveTo(x(0), 88); ctx.lineTo(x(0), 88 + visual.items.length * 43); ctx.stroke();
  visual.items.forEach(({ label: name, value }, index) => {
    const y = 94 + index * 43;
    ctx.fillStyle = "#263246";
    label(ctx, name, 30, y + 17, 220);
    ctx.fillStyle = "#7464b5";
    ctx.fillRect(Math.min(x(0), x(value)), y, Math.abs(x(value) - x(0)), 23);
    ctx.fillStyle = "#263246";
    label(ctx, value.toLocaleString("zh-CN", { maximumSignificantDigits: 10 }), 677, y + 17, 94);
  });
}

function goals(ctx: CanvasRenderingContext2D, visual: Extract<ResearchVisual, { kind: "goals" }>) {
  const nodes = [{ id: "mission", parent: "", title: visual.root }, ...visual.nodes];
  const source = new Map(nodes.map((node) => [node.id, node]));
  const levels = new Map<string, number>();
  levels.set("mission", 0);
  for (let pass = 0; pass < 3; pass += 1) {
    nodes.forEach((node) => {
      const parent = levels.get(node.parent);
      if (parent !== undefined && !levels.has(node.id)) levels.set(node.id, parent + 1);
    });
  }
  const rows = new Map<number, number>();
  const boxes = new Map(nodes.map((node) => {
    const depth = Math.min(levels.get(node.id) ?? 3, 3);
    const row = rows.get(depth) ?? 0;
    rows.set(depth, row + 1);
    return [node.id, { x: 28 + 191 * depth, y: 84 + 47 * row }];
  }));
  ctx.strokeStyle = "#a4a0b6";
  for (const node of nodes) {
    const parent = boxes.get(node.parent);
    const child = boxes.get(node.id);
    if (!parent || !child || parent.x >= child.x) continue;
    ctx.beginPath(); ctx.moveTo(parent.x + 162, parent.y + 15); ctx.lineTo(child.x, child.y + 15); ctx.stroke();
  }
  for (const [id, box] of boxes) {
    ctx.fillStyle = id === "mission" ? "#e7e0fa" : "#f2effa";
    ctx.fillRect(box.x, box.y, 162, 30);
    ctx.strokeStyle = "#d6cfea";
    ctx.strokeRect(box.x, box.y, 162, 30);
    ctx.fillStyle = "#263246";
    label(ctx, source.get(id)?.title ?? "", box.x + 8, box.y + 20, 146);
  }
}

export function researchMaterialImage(visual: ResearchVisual, title: string, thumbnail = false): string | undefined {
  if (typeof document === "undefined") return undefined;
  const canvas = document.createElement("canvas");
  const height = visual.kind === "metrics" ? 112 + visual.items.length * 43 : 102 + visual.nodes.length * 47;
  const scale = thumbnail ? 0.4 : 1.5;
  canvas.width = 800 * scale;
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.scale(scale, scale);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 800, height);
  ctx.fillStyle = "#202837";
  ctx.font = '600 23px system-ui, sans-serif';
  label(ctx, title, 28, 42, 744);
  ctx.font = '16px system-ui, sans-serif';
  if (visual.kind === "metrics") metrics(ctx, visual);
  else goals(ctx, visual);
  return canvas.toDataURL("image/png");
}
