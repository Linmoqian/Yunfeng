/* 云枫官网跨设备交互演示
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useEffect, useReducer, useState } from "react";
import { ArrowUpRight, Code2, FlaskConical, Play, RotateCcw, ArrowUp, ChevronDown } from "lucide-react";
import maple from "@yunfeng/ui/assets/maple-mark.png";
import { Laptop, Phone, Tablet } from "./Devices";
import s from "./site.module.css";

const repo = "https://github.com/Linmoqian/Yunfeng";
const faq = [
  ["任务在哪里运行？", "任务由电脑上的云枫服务执行。模型推理位置取决于你配置的模型服务。"],
  [
    "离开电脑后，还能继续对话吗？",
    "可以。电脑需要保持开机并运行云枫，移动端需连接同一局域网中可达的网关。桌面默认网关仅供本机访问。",
  ],
  ["演示会操作我的文件吗？", "这里的文件、测试和实验数据都是固定样例。所有操作只改变当前页面，刷新即可重置。"],
];
import { labels, update, type Action, type Scene } from "./scene";
function Guide() {
  return (
    <section id="guide" className={s.guide}>
      <h2>从你的电脑开始</h2>
      <ol>
        {[
          "安装 Node.js 24、pnpm 和 Rust，按指南启动云枫桌面端。",
          "配置模型与认证，选择本地项目，发送第一个任务。",
          "启动局域网网关，在移动端填写连接地址和令牌。",
        ].map((v, i) => (
          <li key={v}>
            <b>{["启动工作台", "创建任务", "连接手机"][i]}</b>
            <p>{v}</p>
          </li>
        ))}
      </ol>
      <a href={repo + "#快速开始"}>
        查看完整指南 <ArrowUpRight />
      </a>
      <h2 id="faq">常见问题</h2>
      {faq.map(([q, a]) => (
        <details key={q}>
          <summary>
            {q}
            <ChevronDown />
          </summary>
          <p>{a}</p>
        </details>
      ))}
    </section>
  );
}
export default function App() {
  const [scene, send] = useReducer(update, { research: false, phase: 0, desktop: false });

  const { research, phase } = scene;
  useEffect(() => {
    if (phase !== 1) return;
    const timer = setTimeout(() => send("完成"), 1550);
    return () => clearTimeout(timer);
  }, [phase, research]);
  const brand = (
    <a href="#top" className={s.brand}>
      <img src={maple} alt="" />
      云枫 <span>Yunfeng</span>
    </a>
  );
  return (
    <div id="top" className={s.site}>
      <header>
        {brand}
        <nav>
          <a href="#features">功能</a>
          <a href="#guide">使用指南</a>
          <a href="#faq">常见问题</a>
          <a href={repo}>
            GitHub <ArrowUpRight />
          </a>
        </nav>
      </header>
      <main>
        <section className={s.intro}>
          <h1>让工作在设备间延续。</h1>
          <p>
            云枫是你的个人 Agent 工作台。
            <br />
            在电脑上开发与科研，在手机上跟进每一步。
          </p>
          <div className={s.actions}>
            <a href="#demo" onClick={() => send("重播")}>
              <Play fill="currentColor" />
              体验演示
            </a>
            <a href="#guide">
              快速开始 <ArrowUpRight />
            </a>
          </div>
        </section>
        <Demo scene={scene} send={send} />
        <section id="features" className={s.board}>
          <h2>任务进度，一目了然。</h2>
          <p>打开平板，点选任务查看详情。</p>
          <Tablet key={String(research)} {...scene} />
        </section>
        <section className={s.story}>
          <div>
            <h2>
              离开电脑，
              <br />
              接着聊。
            </h2>
            <p>在手机上查看执行记录、补充要求，或确认下一步操作。电脑继续处理项目里的文件。</p>
            <a href="#demo" onClick={() => send("重播")}>
              试试手机审批 <ArrowUpRight />
            </a>
          </div>
          <div>
            <Phone {...scene} conversation />
          </div>
        </section>
        <Modes send={send} />
        <Guide />
      </main>
      <footer>
        {brand}
        <a href={repo + "/blob/main/docs/README.md"}>文档</a>
        <a href={repo}>GitHub</a>
        <a href="#top">
          顶部
          <ArrowUp />
        </a>
      </footer>
    </div>
  );
}

function Demo({ scene, send }: { scene: Scene; send: (action: Action) => void }) {
  const [full, setFull] = useState(false);
  const { research, phase, desktop } = scene;
  function decide(yes: boolean) {
    setFull(false);
    send(yes ? "同意" : "拒绝");
  }
  return (
    <section id="demo" className={s.demo}>
      <div className={s.toggle}>
        {(["开发", "科研"] as const).map((v, i) => (
          <button key={v} aria-pressed={research === !!i} onClick={() => send(v)}>
            {i ? <FlaskConical /> : <Code2 />}
            {v}
          </button>
        ))}
      </div>
      <div className={s.switcher}>
        {(["手机", "电脑"] as const).map((v, i) => (
          <button key={v} aria-pressed={desktop === !!i} onClick={() => send(v)}>
            {v}
          </button>
        ))}
      </div>
      <div className={s.stage} data-pc={desktop}>
        <div className={s.pc}>
          <Laptop {...scene} full={full} />
        </div>
        <div className={s.cell}>
          <Phone {...scene} decide={decide} />
        </div>
      </div>
      {desktop && (
        <button className={s.zoom} onClick={() => setFull(!full)}>
          {full ? "放大任务" : "查看完整电脑"}
        </button>
      )}
      <div className={s.caption}>
        <span aria-live="polite">本地演示 · {phase ? labels[phase] : "试试在手机上点「同意」"}</span>
        <button onClick={() => send("重播")}>
          <RotateCcw />
          重播
        </button>
      </div>
    </section>
  );
}

function Modes({ send }: { send: (action: Action) => void }) {
  return (
    <section className={s.modes}>
      <h2>从代码到实验</h2>
      <p>开发时检查改动、运行测试。科研时拆解目标、复验结果。</p>
      <div className={s.tree} aria-label="科研目标关系图">
        <b>源码压缩优化</b>
        <span>
          建立基线<small>测量压缩体积</small>
        </span>
        <span>
          优化与验证<small>核对解压结果</small>
        </span>
      </div>
      <div className={s.actions}>
        <a href="#demo" onClick={() => send("开发")}>
          <Code2 />
          查看开发流程
        </a>
        <a href="#demo" onClick={() => send("科研")}>
          <FlaskConical />
          对比实验结果
        </a>
      </div>
    </section>
  );
}
