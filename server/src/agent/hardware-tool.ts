// Pi 开发工具从当前会话解析原任务，模型不能选择身份、设备、清单或参数。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { StringEnum, Type } from "@earendil-works/pi-ai";
import { defineTool } from "./sdk.js";
import { agentStation, hardwareRun } from "../hardware/agent-run.js";

export function nativeHardwareTools(session:()=>string,home=agentStation(),tools?:string[]) {
  if (!home || (tools && !tools.includes("app_hardware"))) return [];
  return [defineTool({
    name:"app_hardware",label:"硬件清单",executionMode:"sequential",
    description:"仅执行工程师为当前任务指定的已批准清单。submit 启动并查询，status 只查询。未知时只查原号。设备回执不能替代独立验收。",
    parameters:Type.Object({action:StringEnum(["submit","status"] as const)},{additionalProperties:false}),
    async execute(_id,args,signal) {
      const {getTaskContext}=await import("../task/task-context.js");
      const {store}=getTaskContext();
      const origin=store.findBySession(session());
      if (!origin || !["submit","status"].includes(args.action) || Object.keys(args).length!==1) throw Error("HARDWARE_FORBIDDEN");
      const guard=()=>{
        const task=store.get(origin.id);
        if (!task || task.sessionId!==session() || task.mode==="research" || task.status!=="running"
          || (task.allowedTools && !task.allowedTools.includes("app_hardware"))
          || (task.activeToolNames.length && !task.activeToolNames.includes("app_hardware"))) throw Error("HARDWARE_FORBIDDEN");
      };
      const timeout=AbortSignal.timeout(310000);
      const result=await hardwareRun(home,origin.id,args.action,signal ? AbortSignal.any([signal,timeout]) : timeout,guard);
      return {content:[{type:"text" as const,text:JSON.stringify(result)}],details:result};
    },
  })];
}
