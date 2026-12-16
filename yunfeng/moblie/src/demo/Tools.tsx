/* 仅在演示电脑中浏览样例文件和运行预设终端回显
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useState } from "react";
import { ArrowUp, ChevronLeft, FileText, Folder, Terminal } from "lucide-react";
import type { DemoComputer } from "./computers";
import type { Tool } from "@/components/Sidebar";

interface Item { name: string; text?: string; children?: Item[] }

function files(pc: DemoComputer): Item[] {
  return [
    { name: "docs", children: [
      { name: "guide.md", text: "# " + pc.name + "\n\n在项目列表中打开任务，查看回复、处理审批，或切换到看板。" },
      { name: "notes.txt", text: "本周计划\n1. 检查移动端\n2. 确认演示流程" },
    ] },
    { name: "src", children: [
      { name: "index.ts", text: 'export const workspace = "' + pc.folder + '";' },
    ] },
    { name: "README.md", text: "# " + pc.folder.split("/").pop() + "\n\n演示项目，所有内容保存在内存中。" },
  ];
}

function Preview({ pc, path, push }: { pc: DemoComputer; path: Item[]; push: (item: Item) => void }) {
  const item = path[path.length - 1];
  return <div className="demo-files">
    <p>{[pc.folder, ...path.map(f => f.name)].join("/")}</p>
    {item?.text !== undefined ? <pre>{item.text}</pre> :
      (item?.children ?? files(pc)).map(f => <button key={f.name} onClick={() => push(f)}>
        {f.children ? <Folder size={18} /> : <FileText size={18} />}{f.name}
      </button>)}
  </div>;
}

function TerminalDemo({ pc }: { pc: DemoComputer }) {
  const [tab, setTab] = useState(0);
  const [command, setCommand] = useState("");
  const [, redraw] = useState(0);
  const lines = pc.terminals[tab];
  const run = () => {
    const input = command.trim();
    if (!input) return;
    const result = new Map([
      ["pwd", pc.folder], ["ls", files(pc).map(f => f.name).join("  ")],
      ["whoami", pc.name], ["help", "pwd   ls   whoami   clear"],
    ]);
    if (input === "clear") lines.length = 0;
    else lines.push("$ " + input, result.get(input) ?? "这是模拟终端，输入 help 查看可用命令。");
    setCommand("");
    redraw(count => count + 1);
  };
  return <div className="terminal-demo">
    <div className="sidebar-view-switch">{pc.terminals.map((_, i) =>
      <button key={i} className={"view-switch-item" + (i === tab ? " is-active" : "")}
        onClick={() => setTab(i)}><Terminal size={15} />终端 {i + 1}</button>)}</div>
    <pre aria-live="polite" ref={el => { if (el) el.scrollTop = el.scrollHeight; }}>
      {pc.folder + " · 模拟终端\n输入 pwd、ls、whoami 或 clear\n\n" + lines.join("\n")}
    </pre>
    <form onSubmit={e => { e.preventDefault(); run(); }}>
      <span>$</span><input value={command} placeholder="输入示例命令" aria-label="命令"
        autoCapitalize="off" autoComplete="off" onChange={e => setCommand(e.target.value)} />
      <button className="composer-button" title="运行示例"><ArrowUp size={18} /></button>
    </form>
  </div>;
}

export function Tools({ pc, tool, close }: { pc: DemoComputer; tool: Tool; close: () => void }) {
  const [path, setPath] = useState<Item[]>([]);
  return <section className="tool-view">
    <header><button className="icon-button" title="返回"
      onClick={() => path.length ? setPath(path.slice(0, -1)) : close()}><ChevronLeft size={21} /></button>
      {tool === "terminal" ? "终端" : "文件"} · {pc.name}</header>
    {tool === "files" ? <Preview path={path} pc={pc} push={item => setPath([...path, item])} /> :
      <TerminalDemo pc={pc} />}
  </section>;
}
