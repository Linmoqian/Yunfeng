// 科研 execute 通过真实设备站处理已审批的预留操作，实验验收独立失败。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { ProjectCore } from "../server/dist/research/core.js";
import { JobExecutor } from "../server/dist/research/executor.js";
import { parsePlan } from "../server/dist/research/validation.js";
import { configureHardwareAgent } from "../server/dist/hardware/agent-run.js";
import { getTaskContext } from "../server/dist/task/task-context.js";

const [, , home,digest]=process.argv;
configureHardwareAgent(home);
const state={...getTaskContext().store.get("other"),status:"running",mode:"research",
  autonomy:{phase:"EXECUTING",jobId:"research",permissions:{commands:[],writeRoots:[]}}};
const jobs=new JobExecutor();
const {promise,resolve}=Promise.withResolvers();
const core=new ProjectCore(()=>state,undefined,undefined,jobs,new AbortController().signal,async result=>resolve(result));
const plan=parsePlan({decision:"act",reason:"试验",steps:[{action:"hardware",id:"run-science",digest}],
  success_condition:{kind:"file_exists",path:"absent-report.json"}});
await assert.rejects(core.execute(plan),/尚未授权/);
state.autonomy.authorizedPlan=JSON.stringify(plan);
assert.equal((await core.execute(plan)).status,"running");
const result=await promise;
assert.equal(result.status,"failed");
assert.match(result.output,/run-science/);
assert.match(result.output,/succeeded/);
assert.equal(result.evaluation.passed,false);
await jobs.close();
