/* 云枫官网跨设备交互演示
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import {
  BatteryFull,
  Wifi,
  Signal,
  Menu,
  Ellipsis,
  Plus,
  ArrowUp,
  Check,
  Folder,
  FileCode2,
  Terminal,
  PanelLeft,
  Search,
  SquarePen,
  ChevronDown,
  ShieldCheck,
} from "lucide-react";
import { Capsule } from "@yunfeng/ui";
import maple from "@yunfeng/ui/assets/maple-mark.png";
import cloud from "@yunfeng/ui/assets/yunfeng-cloud.png";
import { labels, type Scene } from "./scene";
import d from "./devices.module.css";
function sample(r: boolean) {
  return r
    ? {
        title: "源码压缩优化",
        ask: "比较两种压缩参数，验证解压结果。",
        reply: "基线测量完成。下一步提高压缩等级并核对解压结果。",
        action: "执行科研计划",
        code: "level 1 → level 9",
        result: "缩小 14.4%，解压字节一致",
      }
    : {
        title: "修复搜索框交互",
        ask: "修复搜索框清空后列表没有恢复的问题。",
        reply: "已修复过滤逻辑，补充了清空搜索框的回归测试。",
        action: "运行项目测试",
        code: "npm test",
        result: "12 项测试全部通过",
      };
}
export function Laptop({ research: r, phase: p, full }: Scene & { full: boolean }) {
  const x = sample(r);
  return (
    <div className={d.laptop} data-full={full}>
      <div className={d.glass}>
        <div className={d.wall}>
          <div className={d.bar}>
            <b>云枫　 文件　 编辑　 视图　 窗口</b>
            <span>
              <Wifi />　<BatteryFull />　 周二 09:41
            </span>
          </div>
          <div className={d.window}>
            <aside>
              <div className={d.lights}>
                ● <span>●</span> <i>●</i> <PanelLeft />
              </div>
              <strong>
                <img src={maple} alt="" />
                云枫
              </strong>
              <div>
                <SquarePen />
                新建任务
              </div>
              <div>
                <Search />
                寻觅
              </div>
              <div>
                <Folder />
                工作空间
              </div>
              <small>最近会话</small>
              <div className={d.selected}>{x.title}</div>
              <div>整理项目文档</div>
              <div>分析性能数据</div>
              <div>设计任务看板</div>
            </aside>
            <article>
              <b>
                {x.title} <ChevronDown />
              </b>
              <div className={d.question}>{x.ask}</div>
              <strong>
                <img src={cloud} alt="" />
                云枫
              </strong>
              {x.reply}
              <div className={d.tool}>
                <Check /> {r ? "建立基线　24,426 字节" : "读取　src/search.ts"}
              </div>
              <div className={d.tool}>
                <Check /> {r ? "准备复验　level 9" : "编辑　search.test.ts"}
              </div>
              <div className={d.request}>
                <b>
                  <ShieldCheck /> {x.action}
                </b>
                <code>{x.code}</code>
                <span key={p}>{["等待审批", "正在执行…", x.result, "已拒绝，任务暂停"][p]}</span>
              </div>
              <div className={d.input}>
                向云枫发送消息…
                <div>
                  <Plus />　{r ? "科研" : "开发"}　<ChevronDown />
                  <ArrowUp />
                </div>
              </div>
            </article>
            <Inspector research={r} phase={p} />
          </div>
        </div>
      </div>
      <div className={d.base} />
    </div>
  );
}
export function Phone({
  research: r,
  phase: p,
  decide,
  conversation,
}:
  | (Scene & { decide: (yes: boolean) => void; conversation?: false })
  | (Scene & { conversation: true; decide?: never })) {
  const x = sample(r);
  return (
    <div className={d.phone}>
      <div>
        <div className={d.status}>
          9:41
          <i />
          <span>
            <Signal />
            <Wifi />
            <BatteryFull />
          </span>
        </div>
        <div className={d.top}>
          <Menu />
          {x.title}
          <Ellipsis />
        </div>
        <div className={d.question}>{conversation ? "刚才的任务进展如何？" : x.ask}</div>
        <strong>
          <img src={cloud} alt="" />
          云枫
        </strong>
        {x.reply}
        <div className={d.request}>
          <b>
            <ShieldCheck /> {labels[p]}
          </b>
          {x.action}
          <code>{x.code}</code>
          {conversation ? (
            <span>
              {["等待你确认下一步。", "电脑正在处理。", "已完成，结果可在电脑查看。", "操作已取消。"][p]}
            </span>
          ) : p === 0 ? (
            <div className={d.buttons}>
              <button onClick={() => decide(true)}>同意</button>
              <button onClick={() => decide(false)}>拒绝</button>
            </div>
          ) : (
            <span>{["", "正在执行…", r ? "体积缩小 14.4%" : "12 项测试通过", "已拒绝"][p]}</span>
          )}
        </div>
        <div className={d.input}>
          <Plus /> 继续对话…
          <ArrowUp />
        </div>
      </div>
    </div>
  );
}
export function Tablet({ research, phase }: Scene) {
  const title = sample(research).title;
  const [detail, select] = useState("");
  const cards = ["整理项目文档", "检查依赖更新", "补充实验参数", "导入历史记录", "分析性能数据"];
  return (
    <div className={d.tablet}>
      <div className={d.board}>
        <strong>
          <img src={maple} alt="" />
          云枫　 /　任务看板
        </strong>
        <div className={d.cols}>
          {["运行中", "待审批", "待输入", "失败", "已完成"].map((name, i) => (
            <div key={name}>
              <b>{name}</b>
              {[...([1, 0, 4, 2][phase] === i ? [title] : []), cards[i]].map((t) => (
                <button
                  key={t}
                  onClick={() => select(t === title ? "" : t)}
                  aria-pressed={(detail || title) === t}
                >
                  {t}
                  <small>{t === title ? labels[phase] : name}</small>
                </button>
              ))}
            </div>
          ))}
        </div>
        <p>
          <Capsule tone="accent">{detail || title}</Capsule>{" "}
          {detail
            ? ["正在整理目录", "等待确认版本", "等待提供参数", "文件格式不匹配", "已生成性能报告"][
                cards.indexOf(detail)
              ]
            : [sample(research).action, "正在执行", sample(research).result, "已暂停"][phase]}
        </p>
      </div>
    </div>
  );
}

function Inspector({ research: r, phase: p }: Pick<Scene, "research" | "phase">) {
  const x = sample(r);
  return (
    <section>
      <b>{r ? "实验对比" : "文件变更"}</b>
      {r ? (
        <>
          <p>研究目标</p>压缩体积优化<p>基线 · level 1</p>
          <meter aria-label="基线大小" value={1} />
          24,426 字节<p>复验 · level 9</p>
          <meter aria-label="复验大小" value={p === 2 ? 0.856 : 0} />
          {p === 2 ? "−14.4%" : "等待结果"}
        </>
      ) : (
        <>
          <p>
            <FileCode2 /> search.ts　<em>+8</em>
          </p>
          <pre>
            − if (!query) return{"\n"}
            <em>
              + if (!query) {"{"}
              {"\n"}+ resetList(){"\n"}+ return{"\n"}+ {"}"}
            </em>
          </pre>
          <p>
            <FileCode2 /> search.test.ts
          </p>
          <pre>
            <em>+ clearSearch(){"\n"}+ expect(allRows)</em>
          </pre>
        </>
      )}
      <p>
        <Terminal /> 终端
      </p>
      <code data-running={p === 1}>
        $ {p === 1 || p === 2 ? x.code : "_"}
        <br />
        {p === 2 ? "✓ PASS" : p === 1 ? "Running…" : ""}
      </code>
    </section>
  );
}
