// 在临时任务 Server 的数据目录内运行正式 Pi 工具定义，模型不介入。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { nativeHardwareTools } from "../server/dist/agent/hardware-tool.js";
import { getTaskContext } from "../server/dist/task/task-context.js";
import { sessionTools, withExtensionTools } from "../server/dist/agent/session-tools.js";
import { configureHardwareAgent } from "../server/dist/hardware/agent-run.js";

const home=process.argv[2];
assert.equal(sessionTools(home,()=>"dev").customTools.some(t=>t.name==="app_hardware"),false);
configureHardwareAgent(home);
const available=sessionTools(home,()=>"dev").customTools;
assert.ok(!withExtensionTools({getAllTools:()=>available},["read"]).includes("app_hardware"));
assert.equal(nativeHardwareTools(()=>"dev",home,["read"]).length,0);
const tool=available.find(t=>t.name==="app_hardware");
assert.equal(tool.name,"app_hardware");
const run=(args,signal)=>tool.execute("test",args,signal);
await assert.rejects(run({action:"submit",taskId:"other"}),/FORBIDDEN/);
await assert.rejects(run({action:"submit"},AbortSignal.abort()));
const {store}=getTaskContext();
store.update("dev",s=>{s.allowedTools=["read"];});
await assert.rejects(run({action:"submit"}),/FORBIDDEN/);
store.update("dev",s=>{s.allowedTools=["app_hardware"];});
const result=await run({action:"submit"});
assert.equal(result.details.id,"run-agent");
assert.equal(result.details.state,"succeeded");
assert.doesNotMatch(JSON.stringify(result),/delegationId|generation|token|callerNodeId/);
assert.deepEqual((await run({action:"status"})).details,result.details);
