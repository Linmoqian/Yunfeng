/* 从程序详情打开明确的任务和程序实例。
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TaskSurface } from "../src/features/workbench/embedded/TaskSurface";
import { ProgramTasks, ProgramNavigation } from "../src/features/workbench/embedded/ProgramTasks";
import type { MemberCard } from "../src/features/workbench/services/collaborationService";

const member: MemberCard = {
  nodeId: "11111111-1111-4111-8111-111111111111", id: "33333333-3333-4333-8333-333333333333",
  profile: { name: "开发站", kind: "program", enabled: true, access: "observer",
    summary: "", robotControl: false, robot: null, assistant: null },
};
const second = { ...member, nodeId: "22222222-2222-4222-8222-222222222222" };
const tasks = [{ id: "dev", title: "诊断启动", status: "completed" as const }];
const team = [member, second];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

it("程序详情仅列当前可见的关联任务，跳转时保留宿主和实例", async () => {
  const user = userEvent.setup();
  const open = vi.fn();
  vi.stubGlobal("fetch", async (url: string) => {
    if (url !== "/api/hardware/related/" + second.nodeId + "/" + second.id) throw Error("unexpected");
    return Response.json({ taskIds: ["dev", "hidden"], incomplete: true });
  });
  render(<ProgramNavigation tasks={tasks} members={team} current="dev" onOpen={open}>
    <ProgramTasks member={second} />
  </ProgramNavigation>);
  const link = await screen.findByRole("button", { name: "诊断启动" });
  expect(screen.queryByText("hidden")).toBeNull();
  expect(screen.getByText("部分关联记录无法读取")).toBeTruthy();
  await user.click(link);
  expect(open).toHaveBeenCalledWith("dev");
  const params = new URLSearchParams(window.location.search);
  expect(params.get("view")).toBe("embedded");
  expect(params.get("task")).toBe("dev");
  expect(params.get("node")).toBe(second.nodeId);
  expect(params.get("program")).toBe(second.id);
});

it("用户可把当前任务关联到程序，再解除关联，不调用任何设备动作", async () => {
  const user = userEvent.setup();
  const path = "/api/hardware/workspaces/dev/" + member.nodeId + "/" + member.id;
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (url.startsWith("/api/hardware/related/")) return Response.json({ taskIds: [] });
    if (url !== path) throw Error("unexpected");
    calls.push(options.method!);
    return Response.json({ version: 1, programs: options.method === "POST" ? [{nodeId:member.nodeId,memberId:member.id}] : [] });
  });
  render(<ProgramNavigation tasks={tasks} members={team} current="dev" onOpen={vi.fn()}>
    <ProgramTasks member={member} />
  </ProgramNavigation>);
  await user.click(await screen.findByRole("button", { name: "关联当前任务「诊断启动」" }));
  expect(await screen.findByRole("button", { name: "诊断启动" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "解除当前任务关联" }));
  expect(await screen.findByText("暂无可见的关联任务")).toBeTruthy();
  expect(calls).toEqual(["POST","DELETE"]);
});

it("两个同名程序只定位指定宿主，关联撤销后不切换到另一个同名程序", async () => {
  window.history.replaceState(null, "", "/?task=dev&view=embedded&node=" + second.nodeId + "&program=" + second.id);
  let programs = team.map(item => ({ nodeId: item.nodeId, memberId: item.id }));
  vi.stubGlobal("fetch", async (url: string) => url === "/api/hardware/workspaces/dev"
    ? Response.json({ version: 1, programs }) : Response.json({}, { status: 503 }));
  render(<ProgramNavigation tasks={tasks} members={team} current="dev" onOpen={vi.fn()}>
    <TaskSurface taskId="dev" research={false} onGoal={() => {}}>原对话</TaskSurface>
  </ProgramNavigation>);
  const a = await screen.findByRole("button", { name: "开发站 · 11111111" });
  const b = screen.getByRole("button", { name: "开发站 · 22222222" });
  expect(a.getAttribute("aria-pressed")).toBe("false");
  expect(b.getAttribute("aria-pressed")).toBe("true");
  programs = programs.slice(0,1);
  window.dispatchEvent(new Event("yunfeng-program-links"));
  expect(await screen.findByText("目标程序已失效或未关联，未切换设备。")).toBeTruthy();
  expect(screen.getByRole("button", { name: "开发站 · 11111111" }).getAttribute("aria-pressed")).toBe("false");
});

it("过期任务链接明确提示，不能自动转向其他任务", async () => {
  window.history.replaceState(null, "", "/?task=missing&view=embedded&node=" + second.nodeId + "&program=" + second.id);
  const open = vi.fn();
  render(<ProgramNavigation tasks={tasks} members={team} current="missing" onOpen={open}>
    <div>工作区</div>
  </ProgramNavigation>);
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "目标任务不可用，请核对任务链接或访问权限。");
  expect(open).not.toHaveBeenCalled();
});

const source = "/api/hardware/workspaces/dev/" + member.nodeId + "/" + member.id + "/uart";
function openConsole() {
  window.history.replaceState(null, "", "/?task=dev&view=embedded&node=" + member.nodeId + "&program=" + member.id);
  return render(<ProgramNavigation tasks={tasks} members={team} current="dev" onOpen={vi.fn()}>
    <TaskSurface taskId="dev" research={false} onGoal={() => {}}>对话</TaskSurface>
  </ProgramNavigation>);
}

function serveConsole(batch: (after: number) => Promise<Response>) {
  const ids = { taskId: "dev", nodeId: member.nodeId, memberId: member.id };
  vi.stubGlobal("fetch", async (url: string) => {
    if (url === "/api/hardware/workspaces/dev") return Response.json({ version: 1, programs: [ids] });
    if (url === source) return Response.json({ ...ids, channels: [{ id: "read-1", resource: "console", baud: 115200 }] });
    if (url.startsWith(source + "/read-1/")) return batch(Number(url.split("/").at(-1)));
    return Response.json({}, { status:503 });
  });
  return { ...ids, id: "read-1", resource: "console" };
}

it("串口暂停期间仍接收，恢复后可按文本和原始十六进制过滤并看到缺口", async () => {
  const user = userEvent.setup();
  let more = false;
  const ids = serveConsole(async after => {
    const cursor = more ? 4 : 1;
    const row = more ? { text:"FAULT 07", hex:"4641554c54203037" } : { text:"BOOT", hex:"424f4f54" };
    return Response.json({ ...ids, rows: after < cursor ? [{ seq:cursor,timeUs:cursor*1000,...row }] : [],
      gap: Math.max(0,cursor-after-1), cursor, disconnected:false });
  });
  openConsole();
  await user.click(await screen.findByRole("button", { name: "console · 115200" }));
  expect(await screen.findByText("BOOT")).toBeTruthy();
  await user.click(screen.getByRole("button",{name:"暂停滚动"}));
  more=true;
  expect(await screen.findByText("已新增 1 批")).toBeTruthy();
  expect(screen.queryByText("FAULT 07")).toBeNull();
  await user.click(screen.getByRole("button",{name:"继续滚动"}));
  expect(screen.getByText("缺失 2 批")).toBeTruthy();
  const search=screen.getByRole("searchbox",{name:"过滤串口记录"});
  await user.type(search,"fault");
  expect(screen.queryByText("BOOT")).toBeNull();
  expect(screen.getByText("FAULT 07")).toBeTruthy();
  await user.clear(search);
  await user.click(screen.getByRole("button",{name:"十六进制"}));
  await user.type(search,"46 41");
  expect(screen.getByText("46 41 55 4C 54 20 30 37")).toBeTruthy();
  expect(screen.queryByText("42 4F 4F 54")).toBeNull();
});

it("设备站撤回任务的读取权限后清除屏幕上暂停的原始流", async () => {
  const user = userEvent.setup();
  let revoked = false;
  const ids = serveConsole(async after => revoked ? Response.json({}, { status:404 })
    : Response.json({ ...ids, cursor:1, gap:0, disconnected:false,
      rows:after ? [] : [{ seq:1, timeUs:5000, text:"A-ONLY", hex:"412d4f4e4c59" }] }));
  openConsole();
  await user.click(await screen.findByRole("button", { name: "console · 115200" }));
  expect(await screen.findByText("A-ONLY")).toBeTruthy();
  await user.click(screen.getByRole("button",{name:"暂停滚动"}));
  revoked=true;
  expect(await screen.findByText("采集已中断或不可访问，请刷新通道。")).toBeTruthy();
  expect(screen.queryByText("A-ONLY")).toBeNull();
});

it("刷新后可恢复仍在运行的同号通道，切换任务清空原始流", async () => {
  const user = userEvent.setup();
  let failed = true;
  const ids = serveConsole(async after => failed ? Response.json({}, {status:503})
    : Response.json({ ...ids, cursor:1, gap:0, disconnected:false,
      rows:after ? [] : [{ seq:1, timeUs:5000, text:"BACK", hex:"4241434b" }] }));
  const view = openConsole();
  await user.click(await screen.findByRole("button", { name: "console · 115200" }));
  expect(await screen.findByText("采集已中断或不可访问，请刷新通道。")).toBeTruthy();
  failed=false;
  await user.click(screen.getByRole("button", { name: "刷新通道" }));
  expect(await screen.findByText("BACK")).toBeTruthy();
  view.rerender(<TaskSurface taskId="other" research={false} onGoal={() => {}}>另一任务</TaskSurface>);
  expect(screen.queryByText("BACK")).toBeNull();
});

const savedPath = "/api/hardware/workspaces/dev/evidence";
const logRows = [
  {seq:1,timeUs:10000,text:"BOOT",hex:"424f4f54"},
  {seq:2,timeUs:14000,text:"FAIL",hex:"4641494c"},
];

function evidenceConsole(handler: (path: string, init: RequestInit) => Promise<Response>) {
  const ids = serveConsole(async after => Response.json({ ...ids, cursor:2, gap:0, disconnected:false, rows:logRows.slice(after) }));
  const read = window.fetch;
  vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
    url.includes("/evidence") || url.includes("/diagnosis/") || init?.method === "POST" ? handler(url, init) : read(url,init));
  return openConsole();
}

it("逆选两批只发送标记和边界，切回原任务后从证据回放", async () => {
  const user = userEvent.setup();
  const saved = { id:"item", taskId:"dev", operation:"read-1", resource:"console", kind:"clip", from:1,to:2,
    label:"重启失败",nodeId:member.nodeId,memberId:member.id,createdAt:1000,digest:"a".repeat(64) };
  const requests: unknown[] = [];
  const view = evidenceConsole(async (url,init) => {
    if (url === source + "/read-1/clips") {
      requests.push(JSON.parse(String(init.body)));
      return Response.json(saved);
    }
    if (url === savedPath) return Response.json({items:[saved]});
    if (url === savedPath+"/item") return Response.json({...saved,rows:logRows});
    return Response.json({items:[]});
  });
  await user.click(await screen.findByRole("button",{name:"console · 115200"}));
  await user.click(await screen.findByRole("button",{name:"选择第 2 批"}));
  await user.click(screen.getByRole("button",{name:"选择第 1 批"}));
  await user.type(screen.getByLabelText("片段标记"),"重启失败");
  await user.click(screen.getByRole("button",{name:"保存片段"}));
  expect(await screen.findByText("片段已保存")).toBeTruthy();
  expect(requests).toEqual([{from:1,to:2,label:"重启失败"}]);
  for (const id of ["other","dev"]) {
    window.history.replaceState(null,"","/?task="+id+"&view=embedded");
    view.rerender(<TaskSurface taskId={id} research={false} onGoal={() => {}}>对话</TaskSurface>);
    window.dispatchEvent(new PopStateEvent("popstate"));
    await user.click(await screen.findByRole("button",{name:"证据"}));
    if (id === "other") expect(await screen.findByText("当前任务没有保存的证据")).toBeTruthy();
  }
  await user.click(await screen.findByRole("button",{name:"重启失败"}));
  expect(await screen.findByText("FAIL")).toBeTruthy();
});

it("手动开启录制，证据页可停止录制并区分容量耗尽", async () => {
  const user = userEvent.setup();
  const item = { id:"rec", taskId:"dev", operation:"read-1", resource:"console", kind:"recording",
    state:"recording",from:1,to:2,label:"console 录制",nodeId:member.nodeId,memberId:member.id,createdAt:1000 };
  let active = false;
  const posts: string[] = [];
  evidenceConsole(async (url,init) => {
    if (init.method === "POST") posts.push(url);
    if (url === source + "/read-1/record") {
      active = true;
      return Response.json(item);
    }
    if (url === savedPath+"/rec/stop") {
      active = false;
      return Response.json({...item,state:"stopped",reason:"manual"});
    }
    if (url === savedPath || url === savedPath + "/recordings") return Response.json({items:[
      active ? item : {...item,state:"stopped",reason:"manual"},
      {...item,id:"full",state:"stopped",reason:"capacity"},
    ]});
    return Response.json({}, {status:404});
  });
  await user.click(await screen.findByRole("button",{name:"console · 115200"}));
  await user.click(await screen.findByRole("button",{name:"开始录制"}));
  expect(await screen.findByText("录制中，可在证据页停止")).toBeTruthy();
  await user.click(screen.getByRole("button",{name:"证据"}));
  expect(await screen.findByText("达到容量上限")).toBeTruthy();
  await user.click(screen.getByRole("button",{name:"停止录制"}));
  const evidence = within(screen.getByRole("region",{name:"任务证据"}));
  expect(await evidence.findByText("已手动停止")).toBeTruthy();
  expect(posts).toEqual([source+"/read-1/record",savedPath+"/rec/stop"]);
});

it("串口提问必须明确确认预览，迟到的回答不抢占新选区，按引用回到原批次", async () => {
  const user = userEvent.setup();
  const items = ["one","two"].map((id,i)=>({ id,taskId:"dev",nodeId:member.nodeId,memberId:member.id,
    operation:"read-1",digest:id,resource:"console",label:i?"下一片段":"异常片段",kind:"clip",from:i+1,to:i+1 }));
  const posts: string[] = [];
  let finish!: (reply: Response) => void;
  const answer = new Promise<Response>(resolve=>{finish=resolve;});
  const citation = { evidenceId:"one",from:1,to:1,operation:"read-1",digest:"one",resource:"console",decoder:"utf8-v1" };
  const diag = "/api/hardware/workspaces/dev/diagnosis";
  evidenceConsole(async (url,init) => {
    if (init.method === "POST") posts.push(url);
    if (url === savedPath) return Response.json({items});
    if (url === diag+"/preview") return Response.json({provider:"local-test",modelId:"test",ticket:"approval",
      citation,payload:{from:1,to:1,question:"为何重启",missing:0,rows:[logRows[0]]}});
    if (url === diag+"/ask") return answer;
    const index=items.findIndex(item=>url.endsWith("/"+item.id));
    if (index >= 0) return Response.json({...items[index],rows:[logRows[index]]});
    return Response.json({items:[]});
  });
  await user.click(await screen.findByRole("button",{name:"证据"}));
  await user.click(await screen.findByRole("button",{name:"异常片段"}));
  await user.click(await screen.findByRole("button",{name:"选区提问"}));
  await user.type(screen.getByLabelText("诊断问题"),"为何重启");
  await user.click(screen.getByRole("button",{name:"预览外发内容"}));
  expect(await screen.findByText(/local-test/)).toBeTruthy();
  expect(posts).toEqual([diag+"/preview"]);
  await user.click(screen.getByRole("button",{name:"授权本次并提问"}));
  await user.click(screen.getByRole("button",{name:"下一片段"}));
  finish(Response.json({id:"reply",taskId:"dev",provider:"local-test",modelId:"test",question:"为何重启",citation,
    answer:{observed:"已出现启动标识",hypothesis:"未知原因",unknown:"缺少前文",verify:"核对复位来源"}}));
  expect(await screen.findByText("已出现启动标识")).toBeTruthy();
  expect(await screen.findByText("只读回放 · 下一片段")).toBeTruthy();
  await user.click(screen.getByRole("button",{name:"回看 console 第 1–1 批"}));
  expect(await screen.findByText("只读回放 · 异常片段")).toBeTruthy();
  expect(posts).toEqual([diag+"/preview",diag+"/ask"]);
});

it("远端读取中断后从原游标恢复，可见缺批与跨机时差范围", async () => {
  const user = userEvent.setup();
  let phase = 0;
  const ids = serveConsole(async after => {
    if (phase === 1) return Response.json({}, {status:503});
    const cursor = phase ? 5 : 1;
    return Response.json({ ...ids, cursor, gap:Math.max(0,cursor-after-1), disconnected:false,
      clock:{offsetMs:35,uncertaintyMs:70},
      rows:after < cursor ? [{seq:cursor,timeUs:cursor*1000,text:phase ? "POST" : "PRE",hex:"41"}] : [] });
  });
  openConsole();
  await user.click(await screen.findByRole("button",{name:"console · 115200"}));
  expect(await screen.findByText("PRE")).toBeTruthy();
  phase=1;
  expect(await screen.findByText("采集已中断或不可访问，请刷新通道。")).toBeTruthy();
  phase=2;
  await user.click(screen.getByRole("button",{name:"刷新通道"}));
  expect(await screen.findByText("POST")).toBeTruthy();
  expect(screen.getAllByText("PRE")).toHaveLength(1);
  expect(screen.getByText("缺失 3 批")).toBeTruthy();
  expect(screen.getByText("设备站时差 +35 ± 70 ms")).toBeTruthy();
});

it("时间轴只展示当前任务和程序的操作回执，未知状态不显示为成功",async()=>{
  const user=userEvent.setup();
  const ids=serveConsole(async()=>Response.json({}));
  const fallback=window.fetch;
  const endpoint=source.replace(/uart$/,"operations");
  let other=false;
  vi.stubGlobal("fetch",(url:string,init:RequestInit)=>url===endpoint ? Promise.resolve(Response.json({items:[
    {...ids,id:"boot-check",digest:"f".repeat(64),state:"unknown",taskId:other?"wrong":"dev"}]})) : fallback(url,init));
  openConsole();
  await user.click(await screen.findByRole("button",{name:"时间轴"}));
  expect(await screen.findByText("boot-check")).toBeTruthy();
  expect(screen.getByText("结果待核实")).toBeTruthy();
  other=true;
  await user.click(screen.getByRole("button",{name:"刷新操作记录"}));
  expect(await screen.findByText("无法核对操作记录")).toBeTruthy();
  expect(screen.queryByText("boot-check")).toBeNull();
});
