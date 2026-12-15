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
