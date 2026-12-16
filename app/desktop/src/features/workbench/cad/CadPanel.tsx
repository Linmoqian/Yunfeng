/* 任务内编辑 Sculta 脚本、请求 AI 修改并预览零件。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import { ArrowLeft, Play, Send } from "lucide-react";
import { sample } from "./model";
import { usePreview } from "./usePreview";
import styles from "./Cad.module.css";

export type Chat = ReadonlyArray<{ role: string; text: string; streaming?: boolean }>;
type Props = { conversation?: Chat; onGoal: (text: string) => void; close: () => void; sending?: boolean };

function latestScript(chat: Chat) {
  for (let i = chat.length - 1; i >= 0; i--) {
    const item = chat[i];
    if (item.role !== "assistant" || item.streaming) continue;
    const match = item.text.match(/^```sculta(?:-pipe)?[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/im);
    if (match?.[1].trim()) return match[1].trim();
  }
}

export function CadPanel({ conversation = [], onGoal, close, sending }: Props) {
  const [source, setSource] = useState(sample);
  const [goal, setGoal] = useState("");
  const { result, run, busy } = usePreview(sample);
  const reply = latestScript(conversation);
  function edit(value: string) {
    setSource(value);
    run();
  }
  function send() {
    onGoal(`用 Sculta-Pipe 建模，单位 mm。只返回一个标为 sculta 的完整代码块，无需调用工具。
需求：${goal.trim()}
当前脚本：
${source}
语法示例：plate = box(80,50,6) | cut(cyl(10,10))，cyl 参数为半径和高度。`);
  }
  return <aside aria-label="AI CAD 工作台" className={styles.panel}>
    <header>
      <button type="button" onClick={close} aria-label="返回对话" title="返回对话"><ArrowLeft size={16}/></button>
      <strong>AI CAD</strong><span>Sculta · mm</span>
    </header>
    <div className={styles.preview} aria-live="polite">
      {!result ? (busy ? "正在构建模型…" : "脚本已修改，点击预览更新模型") :
        "error" in result ? <div role="alert">{result.error}</div> :
        <img src={result.png} alt="模型四视图"/>}
    </div>
    {result && "parts" in result && <>
      {Object.entries(result.parts).map(([name, part]) => <div key={name} className={styles.part}>
        <strong>{name}</strong> · {part.watertight ? "水密" : "非水密"} · {part.size.map(n => Number(n.toFixed(3))).join(" × ")} mm
      </div>)}
      {result.warnings.map((warning, i) => <div key={i}>{warning}</div>)}
    </>}
    <div className={styles.bar}>
      <button className={styles.primary} disabled={!source.trim() || busy} onClick={() => run(source)}><Play size={14}/>预览</button>
      {result && "png" in result && (["step","stl","png"] as const).map(ext =>
        <a key={ext} href={result[ext]} download={`sculta.${ext}`} title={`导出 ${ext.toUpperCase()}`}>{ext.toUpperCase()}</a>)}
    </div>
    <textarea aria-label="Sculta 脚本" spellCheck={false} rows={6} value={source} onChange={e => edit(e.target.value)} />
    <textarea aria-label="建模需求" rows={2} placeholder="描述改动，如将板厚改为 8 mm" value={goal} onChange={e => setGoal(e.target.value)} />
    <div className={styles.bar}>
      <button className={styles.primary} disabled={!goal.trim() || sending} onClick={send}><Send size={14}/>发送给 AI</button>
      <button disabled={!reply || reply === source} onClick={() => reply && edit(reply)}>载入回复</button>
    </div>
    <small>需求和脚本将发送到当前对话。载入回复会替换草稿，关闭前请复制保留。</small>
  </aside>;
}
