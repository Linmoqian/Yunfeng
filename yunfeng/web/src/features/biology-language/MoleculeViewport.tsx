/* 交互分子视口，支持旋转、缩放和基于真实坐标的原子读取。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Button, Segmented } from "antd";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  moleculeFrame, paintMolecule, pickMoleculeAtom, projectMolecule,
  type MolecularAtom, type MolecularStructure, type MoleculeCamera, type MoleculeStyle,
} from "./moleculeGeometry";
import styles from "./MoleculeViewport.module.css";

export type { MolecularStructure } from "./moleculeGeometry";

const HOME_CAMERA: MoleculeCamera = { pitch: 0.34, yaw: -0.53, zoom: 1 };
const REPRESENTATIONS: { label: string; value: MoleculeStyle }[] = [
  { label: "球棍", value: "balls" },
  { label: "线框", value: "sticks" },
];

type PointerGesture = { id: number; startX: number; startY: number; camera: MoleculeCamera; moved: boolean };

function zoomed(camera: MoleculeCamera, factor: number): MoleculeCamera {
  return { ...camera, zoom: Math.max(0.38, Math.min(3.6, camera.zoom * factor)) };
}

function atomName(atom: MolecularAtom, index: number): string {
  const prefix = atom.group === "receptor" ? "受体 · " : atom.group === "ligand" ? "配体 · " : "";
  return `${prefix}${atom.label ?? `${atom.element} ${index + 1}`}`;
}

export function MoleculeViewport({ structure, label }: { structure: MolecularStructure; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<PointerGesture | null>(null);
  const helpId = useId();
  const selectId = useId();
  const [camera, setCamera] = useState(HOME_CAMERA);
  const [style, setStyle] = useState<MoleculeStyle>("balls");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [selection, setSelection] = useState<{ structure: MolecularStructure; index: number }>();
  const selected = selection?.structure === structure ? selection.index : undefined;
  const atom = selected === undefined ? undefined : structure.atoms[selected];
  const frame = useMemo(() => moleculeFrame(structure.atoms), [structure]);
  const projected = useMemo(() => projectMolecule(structure.atoms, frame, camera, size.width, size.height, style),
    [structure, frame, camera, size, style]);
  const atomOptions = useMemo(() => structure.atoms.map((item, index) =>
    <option key={index} value={index}>{atomName(item, index)}</option>), [structure]);
  const mixed = structure.atoms.some((item) => item.group === "receptor");

  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    function measure() {
      if (!target) return;
      const { width, height } = target.getBoundingClientRect();
      setSize((current) => current.width === width && current.height === height ? current : { width, height });
    }
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(target);
    function wheel(event: WheelEvent) {
      if (document.activeElement !== target || event.deltaY === 0) return;
      event.preventDefault();
      setCamera((current) => zoomed(current, Math.exp(-Math.max(-2, Math.min(2, event.deltaY / 120)) * 0.13)));
    }
    target.addEventListener("wheel", wheel, { passive: false });
    return () => { observer?.disconnect(); target.removeEventListener("wheel", wheel); };
  }, []);

  useEffect(() => {
    const target = canvas.current;
    if (!target || !size.width || !size.height) return;
    const context = target.getContext("2d");
    if (!context) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const backingWidth = Math.round(size.width * ratio);
    const backingHeight = Math.round(size.height * ratio);
    if (target.width !== backingWidth) target.width = backingWidth;
    if (target.height !== backingHeight) target.height = backingHeight;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
    paintMolecule(context, projected, structure.bonds, style, selected);
  }, [projected, selected, size, structure.bonds, style]);

  function select(index: number | undefined) {
    setSelection(index === undefined ? undefined : { structure, index });
  }

  function startGesture(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || gesture.current) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    gesture.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, camera, moved: false };
  }

  function rotate(event: PointerEvent<HTMLCanvasElement>) {
    const pointer = gesture.current;
    if (!pointer || event.pointerId !== pointer.id) return;
    const dx = event.clientX - pointer.startX;
    const dy = event.clientY - pointer.startY;
    if (!pointer.moved && Math.hypot(dx, dy) < 4) return;
    pointer.moved = true;
    setCamera((current) => ({ ...current, yaw: pointer.camera.yaw + dx * 0.013, pitch: pointer.camera.pitch + dy * 0.013 }));
  }

  function finishGesture(event: PointerEvent<HTMLCanvasElement>) {
    const pointer = gesture.current;
    if (!pointer || event.pointerId !== pointer.id) return;
    gesture.current = null;
    if (pointer.moved) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    select(pickMoleculeAtom(projected, event.clientX - bounds.left, event.clientY - bounds.top));
  }

  function keyboard(event: KeyboardEvent<HTMLCanvasElement>) {
    if (event.key === "+" || event.key === "=") setCamera((current) => zoomed(current, 1.18));
    else if (event.key === "-" || event.key === "−") setCamera((current) => zoomed(current, 1 / 1.18));
    else if (event.key === "Home") setCamera(HOME_CAMERA);
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const delta = event.key === "ArrowLeft" ? -0.15 : 0.15;
      setCamera((current) => ({ ...current, yaw: current.yaw + delta }));
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const delta = event.key === "ArrowUp" ? -0.15 : 0.15;
      setCamera((current) => ({ ...current, pitch: current.pitch + delta }));
    } else return;
    event.preventDefault();
  }

  return <section className={styles.viewport} aria-label={`${label}的三维结构`}>
    <div className={styles.toolbar}>
      <Segmented<MoleculeStyle> size="small" aria-label="结构显示方式" value={style} options={REPRESENTATIONS} onChange={setStyle} />
      <div className={styles.controls}>
        <Button size="small" type="text" aria-label="缩小结构" title="缩小结构"
          icon={<ZoomOut size={16} />} onClick={() => setCamera((current) => zoomed(current, 1 / 1.18))} />
        <Button size="small" type="text" aria-label="放大结构" title="放大结构"
          icon={<ZoomIn size={16} />} onClick={() => setCamera((current) => zoomed(current, 1.18))} />
        <Button size="small" type="text" aria-label="重置视角" title="重置视角"
          icon={<RotateCcw size={15} />} onClick={() => setCamera(HOME_CAMERA)} />
      </div>
    </div>
    <canvas className={styles.canvas} ref={canvas} tabIndex={0} aria-label={`${label}的三维视口`} aria-describedby={helpId}
      onPointerDown={startGesture} onPointerMove={rotate} onPointerUp={finishGesture}
      onPointerCancel={() => { gesture.current = null; }} onLostPointerCapture={() => { gesture.current = null; }}
      onKeyDown={keyboard} />
    <div className={styles.guidance}>
      <span id={helpId}>拖动旋转。聚焦后用滚轮缩放，也可用方向键、+ 和 −。</span>
      {mixed && <span className={styles.legend}><span>配体</span><span>受体口袋</span></span>}
    </div>
    <div className={styles.atom}>
      <label htmlFor={selectId}>原子</label>
      <select id={selectId} value={selected ?? ""} onChange={(event) => select(event.target.value ? Number(event.target.value) : undefined)}>
        <option value="">选择或点取原子</option>
        {atomOptions}
      </select>
      {atom && <output className={styles.coordinates} aria-live="polite">
        <strong>{atom.element}</strong> X {atom.x.toFixed(2)} · Y {atom.y.toFixed(2)} · Z {atom.z.toFixed(2)} Å
      </output>}
    </div>
  </section>;
}
