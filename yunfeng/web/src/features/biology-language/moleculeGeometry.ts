/* 三维分子坐标的相机投影、深度排序和 Canvas 绘制。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */

export interface MolecularAtom {
  element: string;
  x: number;
  y: number;
  z: number;
  label?: string;
  group?: "ligand" | "receptor";
}

export interface MolecularStructure {
  atoms: readonly MolecularAtom[];
  bonds: readonly { from: number; to: number; order?: number }[];
}

export interface MoleculeCamera {
  pitch: number;
  yaw: number;
  zoom: number;
}

export type MoleculeStyle = "balls" | "sticks";

interface ProjectedAtom {
  index: number;
  x: number;
  y: number;
  depth: number;
  radius: number;
  color: string;
  receptor: boolean;
}

const ELEMENT_COLORS: Readonly<Record<string, string>> = {
  H: "#dce1eb",
  C: "#66748c",
  N: "#4269c0",
  O: "#d84c59",
  S: "#d09a27",
  P: "#dc7a37",
  F: "#69a54c",
  Cl: "#69a54c",
};

export function moleculeFrame(atoms: readonly MolecularAtom[]) {
  if (!atoms.length) return { x: 0, y: 0, z: 0, radius: 1 };
  const bounds = atoms.reduce((box, atom) => ({
    minX: Math.min(box.minX, atom.x),
    minY: Math.min(box.minY, atom.y),
    minZ: Math.min(box.minZ, atom.z),
    maxX: Math.max(box.maxX, atom.x),
    maxY: Math.max(box.maxY, atom.y),
    maxZ: Math.max(box.maxZ, atom.z),
  }), { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity });
  const x = (bounds.minX + bounds.maxX) / 2;
  const y = (bounds.minY + bounds.maxY) / 2;
  const z = (bounds.minZ + bounds.maxZ) / 2;
  const radius = atoms.reduce((max, atom) => Math.max(max, Math.hypot(atom.x - x, atom.y - y, atom.z - z)), 0.4);
  return { x, y, z, radius };
}

export function projectMolecule(
  atoms: readonly MolecularAtom[],
  frame: ReturnType<typeof moleculeFrame>,
  camera: MoleculeCamera,
  width: number,
  height: number,
  style: MoleculeStyle,
): ProjectedAtom[] {
  const sinYaw = Math.sin(camera.yaw);
  const cosYaw = Math.cos(camera.yaw);
  const sinPitch = Math.sin(camera.pitch);
  const cosPitch = Math.cos(camera.pitch);
  const scale = Math.min(width, height) * 0.32 / frame.radius * camera.zoom;
  const cameraDistance = frame.radius * 4;
  return atoms.map((atom, index) => {
    const dx = atom.x - frame.x;
    const dy = atom.y - frame.y;
    const dz = atom.z - frame.z;
    const rx = dx * cosYaw + dz * sinYaw;
    const rz = -dx * sinYaw + dz * cosYaw;
    const ry = dy * cosPitch - rz * sinPitch;
    const depth = dy * sinPitch + rz * cosPitch;
    const perspective = cameraDistance / (cameraDistance - depth);
    const receptor = atom.group === "receptor";
    const atomicRadius = atom.element === "H" ? 0.21 : atom.element === "S" ? 0.36 : 0.29;
    const radius = Math.max(style === "sticks" ? 2.5 : 3.5,
      Math.min(24, atomicRadius * scale * perspective * (style === "sticks" ? 0.35 : receptor ? 0.62 : 1)));
    return { index, x: width / 2 + rx * scale * perspective, y: height / 2 - ry * scale * perspective, depth,
      radius, receptor, color: ELEMENT_COLORS[atom.element] ?? "#61747a" };
  });
}

function drawBond(ctx: CanvasRenderingContext2D, from: ProjectedAtom, to: ProjectedAtom, order: number | undefined, style: MoleculeStyle) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length < 0.5) return;
  const width = style === "balls" ? Math.min(8, Math.max(2.7, (from.radius + to.radius) / 4)) : 1.7;
  const paths = order === 2 ? [-0.5, 0.5] : order === 3 ? [-1, 0, 1] : [0];
  ctx.globalAlpha = from.receptor && to.receptor ? 0.48 : 0.93;
  ctx.lineCap = "round";
  ctx.lineWidth = paths.length === 1 ? width : width * 0.58;
  paths.forEach((offset) => {
    const shiftX = -dy / length * offset * width * 1.35;
    const shiftY = dx / length * offset * width * 1.35;
    const midX = (from.x + to.x) / 2 + shiftX;
    const midY = (from.y + to.y) / 2 + shiftY;
    ctx.beginPath();
    ctx.moveTo(from.x + shiftX, from.y + shiftY);
    ctx.lineTo(midX, midY);
    ctx.strokeStyle = from.color;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(midX, midY);
    ctx.lineTo(to.x + shiftX, to.y + shiftY);
    ctx.strokeStyle = to.color;
    ctx.stroke();
  });
}

function drawAtom(ctx: CanvasRenderingContext2D, atom: ProjectedAtom, style: MoleculeStyle, selected: boolean) {
  const { x, y, radius, color, receptor } = atom;
  ctx.globalAlpha = receptor && !selected ? 0.5 : 1;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  if (style === "balls") {
    const shade = ctx.createRadialGradient(x - radius * 0.33, y - radius * 0.38, 0, x, y, radius);
    shade.addColorStop(0, "#ffffff");
    shade.addColorStop(0.48, color);
    shade.addColorStop(1, color);
    ctx.fillStyle = shade;
  }
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  if (selected) {
    ctx.beginPath();
    ctx.arc(x, y, radius + 4, 0, Math.PI * 2);
    ctx.strokeStyle = "#8558b3";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

export function paintMolecule(
  ctx: CanvasRenderingContext2D,
  atoms: readonly ProjectedAtom[],
  bonds: MolecularStructure["bonds"],
  style: MoleculeStyle,
  selected: number | undefined,
) {
  const drawing = atoms.map((atom) => ({ depth: atom.depth, paint: () => drawAtom(ctx, atom, style, atom.index === selected) }));
  for (const bond of bonds) {
    const from = atoms[bond.from];
    const to = atoms[bond.to];
    if (!from || !to) continue;
    drawing.push({ depth: (from.depth + to.depth) / 2, paint: () => drawBond(ctx, from, to, bond.order, style) });
  }
  drawing.sort((a, b) => a.depth - b.depth).forEach((item) => item.paint());
  ctx.globalAlpha = 1;
}

export function pickMoleculeAtom(atoms: readonly ProjectedAtom[], x: number, y: number): number | undefined {
  return atoms.filter((atom) => Math.hypot(atom.x - x, atom.y - y) <= atom.radius + 5)
    .sort((front, back) => back.depth - front.depth)[0]?.index;
}
