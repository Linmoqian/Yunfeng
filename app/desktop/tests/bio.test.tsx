/** bio · 科研工作台 · 科研任务的独立工作空间交互
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { BioPanel } from "../src/features/workbench/bio/BioPanel"

it("从任务打开工作台，离线入口不要求初始化三维引擎", async () => {
  render(<BioPanel taskId="research-1" onGoal={() => {}} />)
  await userEvent.click(screen.getByRole("button", { name: "生物工作台" }))
  expect(await screen.findByRole("button", { name: "离线样例" })).toBeTruthy()
  expect(document.querySelector("canvas")).toBeNull()
})
it("在 FASTA 上定位区间，添加标记并撤销",async()=>{
 const {cleanup}=await import("@testing-library/react")
 cleanup()
 const user=userEvent.setup()
 render(<BioPanel taskId="r" onGoal={()=>{}}/>)
 await user.click(screen.getByText("生物工作台"))
 const file=new File([">sample\nACGT"],"local.fa")
 Object.defineProperty(file,"text",{value:async()=>">sample\nACGT"})
 await user.click(screen.getByRole("button",{name:"导入文件"}))
 await user.upload(screen.getByLabelText("选择文件"),file)
 await user.click(await screen.findByRole("button",{name:"2 C"}))
 await user.type(screen.getByLabelText("标记文字"),"观察")
 await user.click(screen.getByText("添加标记"))
 expect(await screen.findByText(/用户 · 观察/)).toBeTruthy()
 await user.click(screen.getByText("撤销标记"))
 expect(screen.queryByText(/用户 · 观察/)).toBeNull()
})
it("可从来源面板打开离线记录并预览所选位置",async()=>{
 const {cleanup}=await import("@testing-library/react")
 cleanup()
 const {vi}=await import("vitest")
 const records=(await import("../public/bio/samples.json")).default
 vi.stubGlobal("fetch",async (path:string)=>new Response(JSON.stringify(path==="/bio/samples.json"?records:{revision:0,items:[],active:""})))
 try{
   const u=userEvent.setup()
   render(<BioPanel taskId="sample" onGoal={()=>{}}/>)
   await u.click(screen.getByText("生物工作台"))
   await u.click(screen.getByRole("button",{name:"离线样例"}))
   await u.click(await screen.findByText(/P01942/))
   await u.click(await screen.findByRole("button",{name:"1 M"}))
   expect(screen.getByText(/来源与证据/)).toBeTruthy()
   expect(screen.getByLabelText("选区问题")).toBeTruthy()
 }finally{cleanup();vi.unstubAllGlobals()}
})
it("浏览器按任务深链接直接打开生物工作台，且不影响其他任务",async()=>{
 const {cleanup}=await import("@testing-library/react")
 cleanup()
 window.history.replaceState(null,"","/?task=sample&view=bio")
 try{
   render(<><BioPanel taskId="sample" onGoal={()=>{}}/><BioPanel taskId="different" onGoal={()=>{}}/></>)
   expect(screen.getAllByRole("button",{name:"生物工作台"})).toHaveLength(1)
   expect(screen.getByRole("button",{name:"离线样例"})).toBeTruthy()
 }finally{cleanup();window.history.replaceState(null,"","/")}
})
it("可以复制和刷新带有当前任务与视图的地址，关闭后清除视图",async()=>{
 const {cleanup}=await import("@testing-library/react")
 cleanup()
 window.history.replaceState(null,"","/?task=sample")
 try{
   render(<BioPanel taskId="sample" onGoal={()=>{}}/>)
   await userEvent.click(screen.getByRole("button",{name:"生物工作台"}))
   expect(window.location.search).toBe("?task=sample&view=bio")
   await userEvent.click(screen.getByRole("button",{name:"返回对话"}))
   expect(window.location.search).toBe("?task=sample")
 }finally{cleanup();window.history.replaceState(null,"","/")}
})
it("统一工具栏按需展示导入选项，Esc 返回触发按钮",async()=>{
 const {cleanup,within}=await import("@testing-library/react")
 cleanup()
 const user=userEvent.setup()
 render(<BioPanel taskId="toolbar" onGoal={()=>{}}/>)
 await user.click(screen.getByRole("button",{name:"生物工作台"}))
 const tools=within(screen.getByRole("toolbar",{name:"生物对象工具栏"}))
 expect(screen.queryByLabelText("FASTA 类型")).toBeNull()
 const trigger=tools.getByRole("button",{name:"导入文件"})
 await user.click(trigger)
 expect(screen.getByLabelText("FASTA 类型")).toBeTruthy()
 await user.keyboard("{Escape}")
 expect(screen.queryByLabelText("FASTA 类型")).toBeNull()
 expect(document.activeElement).toBe(trigger)
 cleanup()
})

it("重开显示历史证据，跳回原区间且不重放操作",async()=>{
 const {cleanup}=await import("@testing-library/react")
 const {vi}=await import("vitest")
 cleanup()
 const u=userEvent.setup(),calls:string[]=[]
 const item={target:"x",name:"x",id:"x",kind:"DNA",sequence:"ACGT",source:{label:"local"},tracks:[],genes:[],pdb:[]}
 const row={id:"q",target:"x",source:item.source,question:"之前的问题",answer:"证据说明",range:[1,3],receipt:{status:"applied",views:["sequence"]},digest:"1dff3e84fe7877e0673b69bbddcf40124e396e3f9943dd890c91b6a09adb9af0"}
 vi.stubGlobal("fetch",async (_path:string,o:RequestInit)=>{
   const {action}=JSON.parse(String(o.body));calls.push(action)
   return Response.json({history:[row],revision:1,active:"x",items:[item]})
 })
 try{
   render(<BioPanel taskId="restore" onGoal={()=>{}}/>)
   await u.click(screen.getByText("生物工作台"))
   await u.click(await screen.findByText("local · 2–3"))
   expect(await screen.findByText("复制 2–3")).toBeTruthy()
   expect(calls).not.toContain("ask")
   expect(calls).not.toContain("receipt")
 }finally{cleanup();vi.unstubAllGlobals()}
})

it("任务事件只更新本任务且丢弃旧版本",async()=>{
 const {cleanup}=await import("@testing-library/react")
 const {vi}=await import("vitest")
 cleanup()
 let revision=1
 const fetcher=vi.fn(async()=>Response.json({revision,active:"x",items:[{target:"x",name:"x",id:"x",kind:"DNA",sequence:revision===1?"A":"G",tracks:[],genes:[],pdb:[],source:{label:"local"}}]}))
 vi.stubGlobal("fetch",fetcher)
 try{
   render(<BioPanel taskId="sync" onGoal={()=>{}}/>)
   await userEvent.click(screen.getByText("生物工作台"))
   await screen.findByLabelText("1 A")
   const notify=(taskId:string,n:number)=>window.dispatchEvent(new CustomEvent("yunfeng:bio",{detail:{taskId,revision:n}}))
   revision=2
   notify("sync",2)
   await screen.findByLabelText("1 G")
   const n=fetcher.mock.calls.length
   notify("other",3);notify("sync",1)
   await new Promise(resolve=>setTimeout(resolve,30))
   expect(fetcher.mock.calls.length).toBe(n)
 }finally{cleanup();vi.unstubAllGlobals()}
})

it("等待可见序列完成定位再提交回执，保留用户选区",async()=>{
 const {cleanup,waitFor}=await import("@testing-library/react")
 const {vi}=await import("vitest")
 cleanup()
 const item={target:"x",name:"x",id:"x",kind:"DNA",selection:[0,1],sequence:"A".repeat(140),source:{label:"local"},tracks:[],genes:[],pdb:[]}
 const record={id:"q",target:"x",revision:1,source:item.source,question:"定位",answer:"解释",range:[0,1],expected:["sequence"]}
 const acks:unknown[]=[]
 vi.stubGlobal("fetch",async (_path:string,o:RequestInit)=>{
   const body=JSON.parse(String(o.body))
   if(body.action==="receipt")acks.push(body)
   return Response.json({allowed:true,record,reply:{command:{action:"focus_location",start:110,end:111}},revision:1,active:"x",items:[item]})
 })
 try{
   const user=userEvent.setup()
   render(<BioPanel taskId="ack" onGoal={()=>{}}/>)
   await user.click(screen.getByText("生物工作台"))
   await user.type(await screen.findByLabelText("选区问题"),"定位")
   await user.click(screen.getByText("提问"))
   await waitFor(()=>expect(acks).toEqual([expect.objectContaining({status:"applied",views:["sequence"],id:"q"})]))
   expect(screen.getByLabelText("110 A").getAttribute("data-focus")).toBe("true")
   expect(screen.getByText("复制 1–1")).toBeTruthy()
   await user.type(screen.getByLabelText("区间"),"2-3")
   await user.click(screen.getByRole("button",{name:"定位"}))
   expect(screen.getByLabelText("2 A")).toBeTruthy()
   expect(screen.queryByLabelText("110 A")).toBeNull()
 }finally{cleanup();vi.unstubAllGlobals()}
})
