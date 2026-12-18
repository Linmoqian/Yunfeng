/* AutoDock Vina 教学对接的实算姿势及显示用局部口袋。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import type { MolecularStructure } from "./MoleculeViewport";

export const DOCKING_DEMO_META = {
  pdbId: "1IEP",
  receptor: "c-Abl 激酶结构域",
  ligand: "伊马替尼",
  engine: "AutoDock Vina",
  version: "1.2.7",
  seed: 20261130,
  sourceUrl: "https://autodock-vina.readthedocs.io/en/stable/docking_basic.html",
  pdbUrl: "https://www.rcsb.org/structure/1IEP",
  inputUrl: "https://github.com/forlilab/AutoDock-Vina/tree/v1.2.7/example/basic_docking/solution",
} as const;

export interface DemoDockingPose {
  readonly id: number;
  readonly affinity: number;
  readonly structure: MolecularStructure;
}

type Position = readonly [x: number, y: number, z: number];

// 按官方配体 PDBQT 序号，键取自同坐标的 SDF 重原子。
const ligandSites = [
  [1, "N"],
  [2, "C"],
  [3, "O"],
  [5, "C"],
  [6, "C"],
  [7, "C"],
  [8, "C"],
  [9, "C"],
  [10, "C"],
  [11, "C"],
  [12, "N"],
  [14, "C"],
  [15, "C"],
  [16, "C"],
  [17, "N"],
  [18, "C"],
  [19, "N"],
  [20, "C"],
  [21, "C"],
  [22, "C"],
  [23, "C"],
  [24, "N"],
  [25, "C"],
  [26, "C"],
  [27, "C"],
  [28, "C"],
  [29, "C"],
  [30, "C"],
  [31, "C"],
  [32, "C"],
  [33, "N"],
  [34, "C"],
  [35, "C"],
  [36, "C"],
  [37, "C"],
  [38, "N"],
  [39, "C"],
] as const;

const ligandBonds: MolecularStructure["bonds"] = [
  { from: 18, to: 19, order: 2 },
  { from: 18, to: 20, order: 1 },
  { from: 19, to: 17, order: 1 },
  { from: 17, to: 22, order: 2 },
  { from: 17, to: 12, order: 1 },
  { from: 22, to: 21, order: 1 },
  { from: 21, to: 20, order: 2 },
  { from: 12, to: 13, order: 2 },
  { from: 12, to: 14, order: 1 },
  { from: 13, to: 15, order: 1 },
  { from: 15, to: 16, order: 2 },
  { from: 16, to: 11, order: 1 },
  { from: 11, to: 14, order: 2 },
  { from: 11, to: 10, order: 1 },
  { from: 10, to: 4, order: 1 },
  { from: 4, to: 5, order: 2 },
  { from: 4, to: 6, order: 1 },
  { from: 5, to: 7, order: 1 },
  { from: 5, to: 9, order: 1 },
  { from: 7, to: 8, order: 2 },
  { from: 8, to: 3, order: 1 },
  { from: 3, to: 6, order: 2 },
  { from: 3, to: 0, order: 1 },
  { from: 0, to: 1, order: 1 },
  { from: 1, to: 23, order: 1 },
  { from: 1, to: 2, order: 2 },
  { from: 23, to: 24, order: 2 },
  { from: 23, to: 25, order: 1 },
  { from: 24, to: 26, order: 1 },
  { from: 26, to: 28, order: 2 },
  { from: 28, to: 27, order: 1 },
  { from: 28, to: 29, order: 1 },
  { from: 27, to: 25, order: 2 },
  { from: 29, to: 30, order: 1 },
  { from: 30, to: 31, order: 1 },
  { from: 30, to: 32, order: 1 },
  { from: 31, to: 33, order: 1 },
  { from: 33, to: 35, order: 1 },
  { from: 35, to: 36, order: 1 },
  { from: 35, to: 34, order: 1 },
  { from: 34, to: 32, order: 1 },
];

// 显示参考配体 4.5 Å 内原始受体重原子，保留坐标和残基标签。
const receptorSites = [
  ["C", "A LEU 248 · CG", 15.358, 63.175, 9.766],
  ["C", "A LEU 248 · CD2", 15.095, 61.687, 9.832],
  ["C", "A TYR 253 · CB", 18.684, 61.745, 14.751],
  ["C", "A TYR 253 · CG", 17.281, 62.111, 15.155],
  ["C", "A TYR 253 · CD1", 16.601, 63.148, 14.524],
  ["C", "A TYR 253 · CD2", 16.635, 61.427, 16.183],
  ["C", "A TYR 253 · CE1", 15.306, 63.495, 14.905],
  ["C", "A TYR 253 · CE2", 15.344, 61.767, 16.574],
  ["C", "A TYR 253 · CZ", 14.687, 62.799, 15.932],
  ["O", "A TYR 253 · OH", 13.413, 63.123, 16.323],
  ["C", "A VAL 256 · CB", 19.565, 59.973, 11.12],
  ["C", "A VAL 256 · CG1", 18.282, 59.446, 10.489],
  ["C", "A VAL 256 · CG2", 20.12, 58.966, 12.128],
  ["C", "A ALA 269 · C", 16.121, 57.206, 6.899],
  ["O", "A ALA 269 · O", 15.887, 56, 6.889],
  ["C", "A ALA 269 · CB", 14.583, 58.157, 8.619],
  ["C", "A VAL 270 · C", 19.606, 57.048, 7.389],
  ["C", "A VAL 270 · CA", 18.457, 56.827, 6.414],
  ["N", "A VAL 270 · N", 17.332, 57.702, 6.686],
  ["C", "A LYS 271 · CA", 20.934, 56.165, 9.198],
  ["N", "A LYS 271 · N", 19.832, 56.072, 8.262],
  ["C", "A LYS 271 · CB", 20.684, 55.319, 10.447],
  ["C", "A LYS 271 · CG", 21.824, 55.414, 11.465],
  ["C", "A LYS 271 · CD", 21.542, 54.654, 12.745],
  ["C", "A GLU 286 · CG", 20.487, 49.204, 15.395],
  ["C", "A GLU 286 · CD", 20.604, 50.692, 15.147],
  ["O", "A GLU 286 · OE2", 19.551, 51.355, 15.043],
  ["C", "A VAL 289 · CG1", 17.52, 44.285, 17.407],
  ["C", "A MET 290 · CG", 16.531, 47.613, 13.704],
  ["S", "A MET 290 · SD", 16.98, 49.135, 12.889],
  ["C", "A MET 290 · CE", 18.684, 48.806, 12.519],
  ["C", "A ILE 293 · CD1", 13.039, 45.4, 16.83],
  ["C", "A VAL 299 · CB", 10.795, 52.843, 13.957],
  ["C", "A VAL 299 · CG1", 11.989, 52.026, 14.44],
  ["C", "A VAL 299 · CG2", 11.107, 53.575, 12.656],
  ["C", "A ILE 313 · C", 18.563, 52.313, 7.219],
  ["O", "A ILE 313 · O", 18.564, 53.451, 7.694],
  ["C", "A ILE 313 · CB", 19.887, 51.209, 8.994],
  ["C", "A ILE 313 · CG2", 18.583, 50.682, 9.602],
  ["N", "A THR 315 · N", 14.488, 53.206, 7.369],
  ["C", "A THR 315 · CB", 13.279, 53.135, 9.552],
  ["C", "A THR 315 · CG2", 14.424, 52.319, 10.148],
  ["O", "A THR 315 · OG1", 13.462, 54.521, 9.857],
  ["O", "A GLU 316 · O", 11.021, 56.249, 9.081],
  ["C", "A PHE 317 · C", 8.487, 58.898, 8.805],
  ["C", "A PHE 317 · CA", 9.81, 58.56, 8.125],
  ["C", "A PHE 317 · CB", 10.083, 59.558, 6.99],
  ["C", "A PHE 317 · CG", 10.26, 60.978, 7.456],
  ["C", "A PHE 317 · CD1", 11.443, 61.384, 8.067],
  ["C", "A PHE 317 · CE1", 11.602, 62.696, 8.523],
  ["C", "A PHE 317 · CE2", 9.384, 63.22, 7.759],
  ["C", "A PHE 317 · CZ", 10.57, 63.613, 8.369],
  ["C", "A MET 318 · C", 7.109, 61.159, 10.734],
  ["O", "A MET 318 · O", 7.885, 61.936, 11.295],
  ["C", "A MET 318 · CA", 7.324, 59.654, 10.793],
  ["N", "A MET 318 · N", 8.543, 59.313, 10.066],
  ["C", "A MET 318 · CB", 7.428, 59.182, 12.239],
  ["C", "A MET 318 · CG", 7.673, 57.686, 12.379],
  ["C", "A GLY 321 · CA", 8.977, 63.636, 14.629],
  ["N", "A GLY 321 · N", 7.772, 63.727, 13.823],
  ["C", "A PHE 359 · CD2", 15.562, 41.82, 20.653],
  ["C", "A ILE 360 · C", 15.549, 45.785, 25.277],
  ["O", "A ILE 360 · O", 16.429, 45.843, 24.426],
  ["C", "A HIS 361 · C", 16.286, 48.824, 25.452],
  ["O", "A HIS 361 · O", 17.188, 49.124, 24.672],
  ["C", "A HIS 361 · CA", 15.035, 48.118, 24.945],
  ["N", "A HIS 361 · N", 14.813, 46.839, 25.61],
  ["C", "A ARG 362 · CB", 18.788, 49.323, 26.873],
  ["C", "A ARG 362 · CG", 19.318, 47.999, 27.405],
  ["C", "A ARG 362 · CD", 20.759, 47.786, 26.936],
  ["N", "A ARG 362 · NE", 21.169, 46.385, 26.992],
  ["C", "A LEU 370 · CG", 9.803, 58.747, 14.903],
  ["C", "A LEU 370 · CD1", 10.602, 59.733, 15.725],
  ["C", "A LEU 370 · CD2", 10.66, 57.58, 14.446],
  ["C", "A ALA 380 · C", 13.548, 53.446, 19.282],
  ["O", "A ALA 380 · O", 13.346, 53.374, 20.497],
  ["C", "A ALA 380 · CA", 12.37, 53.447, 18.303],
  ["C", "A ALA 380 · CB", 12.49, 54.608, 17.33],
  ["C", "A ASP 381 · C", 17.043, 54.23, 18.679],
  ["O", "A ASP 381 · O", 17.668, 53.621, 17.804],
  ["C", "A ASP 381 · CA", 15.997, 53.536, 19.548],
  ["N", "A ASP 381 · N", 14.768, 53.498, 18.745],
  ["C", "A ASP 381 · CB", 16.463, 52.125, 19.922],
  ["C", "A ASP 381 · CG", 17.682, 52.134, 20.839],
  ["O", "A ASP 381 · OD2", 18.5, 51.193, 20.759],
  ["C", "A PHE 382 · CG", 16.133, 57.863, 17.668],
  ["C", "A PHE 382 · CD2", 15.657, 57.129, 16.586],
  ["C", "A PHE 382 · CE2", 14.331, 57.242, 16.17],
  ["C", "A PHE 382 · CZ", 13.463, 58.096, 16.841],
] as const;

const receptorAtoms: MolecularStructure["atoms"] = receptorSites.map(([element, label, x, y, z]) => ({
  element, label, x, y, z, group: "receptor",
}));

function pose(id: number, affinity: number, positions: readonly Position[]): DemoDockingPose {
  const ligandAtoms = ligandSites.map(([serial, element], index) => {
    const [x, y, z] = positions[index]!;
    return { element, label: `伊马替尼 · ${element}${serial}`, x, y, z, group: "ligand" as const };
  });
  return { id, affinity, structure: { atoms: [...ligandAtoms, ...receptorAtoms], bonds: ligandBonds } };
}

// v1.2.7 Windows CLI 实算输出，固定 seed 20261130。
export const DOCKING_DEMO_POSES: readonly DemoDockingPose[] = [
  pose(1, -13.278, [
    [16.723, 51.903, 14.855],
    [15.719, 51.742, 15.796],
    [14.775, 52.504, 15.937],
    [16.747, 52.805, 13.73],
    [15.823, 54.697, 12.379],
    [16.908, 54.548, 11.401],
    [15.753, 53.844, 13.509],
    [17.887, 53.524, 11.626],
    [17.801, 52.665, 12.781],
    [17.046, 55.436, 10.142],
    [14.842, 55.678, 12.216],
    [15.089, 56.994, 12.575],
    [14.261, 59.222, 12.731],
    [15.515, 59.676, 13.259],
    [14.096, 57.893, 12.41],
    [16.537, 58.715, 13.423],
    [16.311, 57.399, 13.08],
    [13.085, 60.119, 12.497],
    [11.812, 62.27, 12.835],
    [12.968, 61.444, 13.094],
    [10.78, 61.751, 11.977],
    [10.904, 60.475, 11.407],
    [12.006, 59.657, 11.637],
    [15.781, 50.572, 16.724],
    [17.03, 49.837, 16.938],
    [14.576, 50.158, 17.411],
    [17.058, 48.701, 17.826],
    [14.607, 49.046, 18.282],
    [15.831, 48.295, 18.508],
    [15.764, 47.084, 19.457],
    [17.018, 46.704, 20.172],
    [17.333, 47.704, 21.257],
    [16.939, 45.294, 20.763],
    [18.648, 47.339, 22.001],
    [18.268, 44.905, 21.488],
    [18.57, 45.933, 22.58],
    [19.788, 45.538, 23.302],
  ]),
  pose(2, -11.269, [
    [16.118, 51.989, 15.786],
    [15.641, 52.233, 14.509],
    [15.189, 51.376, 13.765],
    [15.964, 50.793, 16.577],
    [16.828, 48.681, 17.604],
    [15.508, 48.404, 18.181],
    [17.04, 49.847, 16.824],
    [14.45, 49.342, 17.937],
    [14.684, 50.523, 17.142],
    [15.199, 47.152, 19.035],
    [17.898, 47.807, 17.809],
    [18.881, 48.096, 18.743],
    [20.901, 49.257, 19.238],
    [20.914, 48.715, 20.567],
    [19.879, 48.926, 18.376],
    [19.856, 47.85, 20.925],
    [18.864, 47.555, 20.015],
    [21.951, 50.184, 18.71],
    [24.171, 50.65, 17.606],
    [23.189, 49.713, 18.102],
    [23.895, 52.057, 17.731],
    [22.699, 52.498, 18.316],
    [21.735, 51.62, 18.801],
    [15.685, 53.629, 13.976],
    [16.955, 54.343, 13.821],
    [14.444, 54.282, 13.619],
    [16.968, 55.695, 13.32],
    [14.461, 55.607, 13.128],
    [15.705, 56.341, 12.969],
    [15.623, 57.787, 12.447],
    [14.347, 58.528, 12.683],
    [14.628, 59.909, 13.221],
    [13.494, 58.62, 11.415],
    [13.311, 60.69, 13.494],
    [12.153, 59.378, 11.686],
    [12.46, 60.772, 12.235],
    [11.204, 61.508, 12.435],
  ]),
  pose(3, -11.09, [
    [16.715, 50.508, 16.038],
    [15.711, 51.453, 15.905],
    [14.684, 51.468, 16.567],
    [16.887, 49.54, 17.093],
    [18.156, 48.533, 19],
    [17.116, 47.513, 19.173],
    [18.036, 49.515, 17.984],
    [15.983, 47.543, 18.293],
    [15.877, 48.55, 17.266],
    [17.18, 46.406, 20.252],
    [19.281, 48.557, 19.828],
    [20.542, 48.289, 19.318],
    [22.585, 49.157, 18.453],
    [23.096, 47.831, 18.264],
    [21.323, 49.335, 18.977],
    [22.258, 46.754, 18.63],
    [21.004, 46.997, 19.146],
    [23.349, 50.398, 18.111],
    [24.956, 51.71, 16.675],
    [24.241, 50.488, 16.962],
    [24.766, 52.834, 17.554],
    [23.904, 52.736, 18.657],
    [23.201, 51.573, 18.957],
    [15.864, 52.529, 14.879],
    [14.957, 53.68, 14.844],
    [16.923, 52.418, 13.899],
    [15.116, 54.695, 13.833],
    [17.076, 53.415, 12.91],
    [16.188, 54.564, 12.849],
    [16.419, 55.589, 11.722],
    [15.804, 56.94, 11.89],
    [14.312, 56.824, 12.08],
    [16.425, 57.712, 13.058],
    [13.65, 58.222, 12.236],
    [15.786, 59.131, 13.205],
    [14.275, 58.991, 13.392],
    [13.679, 60.32, 13.589],
  ]),
];

/** 将固定教学配体的 Vina 模型转成共享同一个口袋的姿势。 */
export function readDemoDockingPoses(pdbqt: string): readonly DemoDockingPose[] {
  if (pdbqt.length > 120_000) throw new Error("教学对接结果超出大小限制");
  const results: DemoDockingPose[] = [];
  for (const block of pdbqt.split(/^MODEL[ \t]+/m).slice(1)) {
    const lines = block.split(/\r?\n/);
    const id = Number(lines[0]?.trim());
    const stop = lines.findIndex((line) => line.trim() === "ENDMDL");
    if (!Number.isInteger(id) || id <= 0 || stop < 2 || results.some((entry) => entry.id === id)) {
      throw new Error("教学对接输出的模型记录不完整");
    }
    const affinityText = lines.find((line) => line.startsWith("REMARK VINA RESULT:"))?.split(/\s+/)[3];
    const affinity = Number(affinityText);
    if (!Number.isFinite(affinity)) throw new Error("教学对接输出缺少评分");

    const atoms = new Map<number, { element: string; position: Position }>();
    for (const line of lines.slice(1, stop)) {
      if (!line.startsWith("ATOM  ") && !line.startsWith("HETATM")) continue;
      const serial = Number(line.slice(6, 11));
      const element = line.slice(12, 16).trim().replace(/^\d+/, "")[0] ?? "";
      if (element === "H") continue;
      const raw = [30, 38, 46].map((start) => line.slice(start, start + 8).trim());
      const coordinates = raw.map(Number);
      if (!Number.isInteger(serial) || atoms.has(serial) || raw.some((value) => !value) || !coordinates.every(Number.isFinite)) {
        throw new Error("教学对接输出包含无效原子坐标");
      }
      atoms.set(serial, { element, position: [coordinates[0]!, coordinates[1]!, coordinates[2]!] });
    }
    if (atoms.size !== ligandSites.length) throw new Error("教学对接输出与固定配体不匹配");

    const positions = ligandSites.map(([serial, element]) => {
      const atom = atoms.get(serial);
      if (!atom || atom.element !== element) throw new Error("教学对接输出与固定配体不匹配");
      return atom.position;
    });
    results.push(pose(id, affinity, positions));
  }
  if (!results.length) throw new Error("教学对接结果不包含有效姿势");
  return results;
}
