/* 工作台序列阅读面板，逐格关联密码子、位点和翻译结果。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Capsule, useYunfengMotion } from "@yunfeng/ui";
import { Button, Segmented } from "antd";
import { ArrowDown, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { displayTriplet, GENETIC_CODE_REFERENCE, TRANSLATION_EXAMPLE, type SequenceNotation } from "./translationExample";
import { MolecularWorkbench } from "./MolecularWorkbench";
import styles from "./BiologyLanguagePanel.module.css";

const NOTATIONS: { label: string; value: SequenceNotation }[] = [
  { label: "mRNA", value: "rna" },
  { label: "DNA 编码链", value: "dna" },
];
const LAST_STEP = TRANSLATION_EXAMPLE.length - 1;
const STEP_INTERVAL = 1100;

type Track = "sequence" | "translation";

export function BiologyLanguagePanel() {
  const [notation, setNotation] = useState<SequenceNotation>("rna");
  const [selected, setSelected] = useState(0);
  const [playing, setPlaying] = useState(false);
  const trackScroll = useRef<HTMLDivElement | null>(null);
  const tiles = useRef<Record<Track, Array<HTMLButtonElement | null>>>({ sequence: [], translation: [] });
  const { reduced, transition } = useYunfengMotion();
  const active = TRANSLATION_EXAMPLE[selected];
  const start = active.range[0] === 1;
  const result = active.translation;
  const triplet = displayTriplet(active.triplet, notation);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      setSelected(selected + 1);
      if (selected + 1 === LAST_STEP) setPlaying(false);
    }, STEP_INTERVAL);
    return () => window.clearTimeout(timer);
  }, [playing, selected]);

  useEffect(() => {
    const scroll = trackScroll.current;
    const tile = tiles.current.sequence[selected];
    if (!scroll || !tile || scroll.scrollWidth <= scroll.clientWidth) return;
    const viewport = scroll.getBoundingClientRect();
    const bounds = tile.getBoundingClientRect();
    const inset = 5;
    const left = bounds.left - viewport.left - inset;
    const right = bounds.right - viewport.right + inset;
    const shift = left < 0 ? left : Math.max(0, right);
    if (shift !== 0) scroll.scrollBy({ left: shift, behavior: reduced ? "instant" : "smooth" });
  }, [reduced, selected]);

  function select(index: number) {
    setPlaying(false);
    setSelected(index);
  }

  function togglePlayback() {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (selected === LAST_STEP) setSelected(0);
    setPlaying(true);
  }

  function handleTileKey(event: KeyboardEvent<HTMLButtonElement>, index: number, track: Track) {
    let next = index;
    let nextTrack = track;
    switch (event.key) {
      case "ArrowLeft": next = Math.max(0, index - 1); break;
      case "ArrowRight": next = Math.min(LAST_STEP, index + 1); break;
      case "ArrowUp": nextTrack = "sequence"; break;
      case "ArrowDown": nextTrack = "translation"; break;
      case "Home": next = 0; break;
      case "End": next = LAST_STEP; break;
      default: return;
    }
    event.preventDefault();
    select(next);
    tiles.current[nextTrack][next]?.focus({ preventScroll: true });
  }

  const detail = result.kind === "stop"
    ? "翻译在这一格结束，肽链在此处不增加氨基酸。"
    : start ? "示例从此处开始翻译，甲硫氨酸位于肽链第 1 位。" : `这一组碱基对应肽链第 ${selected + 1} 位。`;

  return <section className={styles.panel} aria-label="生物学研究语言">
    <div className={styles.content}>
      <header className={styles.header}>
        <div className={styles.heading}><h1>生物学研究语言</h1><Capsule animateOnMount={false}>内置示例</Capsule></div>
        <Segmented<SequenceNotation> aria-label="分子表示" value={notation} options={NOTATIONS} onChange={setNotation} />
      </header>
      <section className={styles.viewer} aria-label="密码子与氨基酸">
        <div className={styles.toolbar}>
          <span className={styles.direction}>阅读方向 <b>5′ → 3′</b></span>
          <div className={styles.controls}>
            <Button aria-label="上一个密码子" title="上一个密码子" icon={<ChevronLeft size={16} />} onClick={() => select(selected - 1)} disabled={selected === 0} />
            <Button aria-label={playing ? "暂停翻译" : selected === LAST_STEP ? "重播翻译" : "播放翻译"} type="primary" icon={playing ? <Pause size={14} /> : <Play size={14} />} onClick={togglePlayback}>{playing ? "暂停" : selected === LAST_STEP ? "重播" : "播放"}</Button>
            <Button aria-label="下一个密码子" title="下一个密码子" icon={<ChevronRight size={16} />} onClick={() => select(selected + 1)} disabled={selected === LAST_STEP} />
          </div>
        </div>
        <div className={styles.scroll} ref={trackScroll}>
          <div className={styles.track}>
            <div className={styles.labels} aria-hidden="true">
              <span>{notation === "rna" ? "密码子" : "三联体"}</span>
              <span>氨基酸</span>
            </div>
            {TRANSLATION_EXAMPLE.map((step, index) => {
              const isSelected = index === selected;
              const letters = displayTriplet(step.triplet, notation);
              const output = step.translation;
              const outputLabel = output.kind === "stop" ? "停止翻译" : `${output.name} ${output.symbol}`;
              return <div className={styles.column} key={step.range[0]} data-active={isSelected}>
                <button type="button" className={styles.tile}
                  aria-label={`${letters}，碱基 ${step.range[0]} 至 ${step.range[1]}`}
                  aria-pressed={isSelected} tabIndex={isSelected ? 0 : -1}
                  ref={(node) => { tiles.current.sequence[index] = node; }}
                  onClick={() => select(index)} onKeyDown={(event) => handleTileKey(event, index, "sequence")}>
                  {[...letters].map((base, position) => <span key={position} data-base={base}>{base}</span>)}
                </button>
                <div className={styles.connector} aria-hidden="true">
                  {isSelected ? <motion.span className={styles.arrow}
                    initial={reduced ? false : { y: -5, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }} transition={transition("enter")}><ArrowDown size={17} /></motion.span>
                    : <ArrowDown size={14} />}
                </div>
                <button type="button" className={styles.tile}
                  aria-label={outputLabel} aria-pressed={isSelected} tabIndex={isSelected ? 0 : -1}
                  ref={(node) => { tiles.current.translation[index] = node; }}
                  onClick={() => select(index)} onKeyDown={(event) => handleTileKey(event, index, "translation")}>
                  {output.kind === "stop" ? <span className={styles.stop}>STOP</span>
                    : <motion.span data-residue={output.symbol} initial={false}
                      animate={{ scale: isSelected && !reduced ? [0.87, 1] : 1 }}
                      transition={transition("feedback")}>{output.symbol}</motion.span>}
                </button>
                <span className={styles.coordinate} aria-hidden="true">{step.range.join("–")}</span>
              </div>;
            })}
          </div>
        </div>
      </section>
      <div className={styles.detail} role="status" aria-live="polite" aria-atomic="true">
        <div className={styles.detailTop}>
          <span className={styles.detailRange}>碱基 {active.range.join("–")}</span>
          <span className={styles.stepCount}>第 {selected + 1} / {TRANSLATION_EXAMPLE.length} 步</span>
        </div>
        <strong><span className={styles.triplet}>{triplet}</span><span className={styles.detailArrow}> → </span>{result.kind === "stop" ? "终止密码子" : `${result.name}（${result.abbreviation}）`}</strong>
        <p>{detail}</p>
      </div>
      <MolecularWorkbench residue={result.kind === "residue" ? result : null} />
      <footer className={styles.source}>
        <a href={GENETIC_CODE_REFERENCE} target="_blank" rel="noreferrer">NCBI 标准遗传密码表（表 1）</a>
        <span>位点从 1 开始</span>
      </footer>
    </div>
  </section>;
}
