// 科研计划的硬件步骤必须单独审批并绑定已批准清单。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePlan } from "../src/research/validation.js";
import { planAuthorized, ProjectCore } from "../src/research/core.js";
import { JobExecutor } from "../src/research/executor.js";
import type { TaskState } from "../src/task/types.js";

test("硬件计划不能继承终端许可，换清单或暂停后不能再进入 execute",async()=>{
  const step={action:"hardware",id:"run-1",digest:"a".repeat(64)};
  const input={decision:"act",reason:"按授权采集",steps:[step],success_condition:{kind:"file_exists",path:"report.json"}};
  const plan=parsePlan(input);
  const state={mode:"research",id:"science",cwd:process.cwd(),autonomy:{phase:"EXECUTING",jobId:"test",
    permissions:{commands:[{program:"*",args:[]}],writeRoots:["."]}}} as TaskState;
  assert.throws(()=>parsePlan({...input,steps:[{...step,agentId:"other"}]}));
  assert.throws(()=>parsePlan({...input,steps:[{...step,digest:""}]}));
  assert.equal(await planAuthorized(state,plan),false);
  state.autonomy!.authorizedPlan=JSON.stringify(plan);
  assert.equal(await planAuthorized(state,plan),true);
  assert.equal(await planAuthorized(state,parsePlan({...input,steps:[{...step,digest:"b".repeat(64)}]})),false);
  state.autonomy!.phase="PAUSED";
  const jobs=new JobExecutor();
  const core=new ProjectCore(()=>state,async()=>"",null!,jobs,new AbortController().signal,async()=>{});
  await assert.rejects(core.execute(plan),/授权|暂停/);
  await jobs.close();
});

test("科研作业缺少绑定时拒绝硬件步骤，不能当成写文件或以存在的报告代替",async()=>{
  const jobs=new JobExecutor();
  const plan=parsePlan({decision:"act",reason:"预留",steps:[{action:"hardware",id:"run",digest:"a".repeat(64)}],
    success_condition:{kind:"file_exists",path:"package.json"}});
  const result=await new Promise<import("../src/research/types.js").Result>(done=>{
    jobs.start("unchecked",process.cwd(),plan,async row=>done(row));
  });
  assert.equal(result.status,"failed");
  assert.match(result.output??"",/HARDWARE_FORBIDDEN/);
  await jobs.close();
});
