// 同机两个真实团队节点通过直接配对 TLS 委派，仅连接示例驱动。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { test } from "node:test";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { components, ext, launch, station } from "./station-fixture.mjs";
import { start, seedTasks } from "./hardware-server.mjs";
import { project } from "./firmware-fixture.mjs";

import { connect, pair, tls } from "./station-pair.mjs";

test("直接配对两节点由发起端委派、原号查询、取消并核对设备端结果",tls,async t=>{
  const {a,b,src,dest,grant}=await pair(t);
  const permission=await grant();
  const target=["--peer",dest.nodeId,"--program",dest.memberId,"--delegation",permission.id,"--task","dev","--id","remote-1"];
  const submit=()=>a.run("remote",...target,"--project","monitor","--resource","console","--action","uart.capture",
    "--baud","115200","--ttl-ms","50000");
  const receipt=await submit();
  assert.equal(receipt.state,"running");
  assert.equal(receipt.nodeId,dest.nodeId);
  assert.equal(receipt.memberId,dest.memberId);
  assert.equal(receipt.callerMemberId,src.ownerId);
  assert.equal(receipt.callerNodeId,src.nodeId);
  assert.deepEqual(await a.run("remote-operation",...target),receipt);
  assert.equal((await b.run("operation","--id","remote-1")).createdAt,receipt.createdAt);
  assert.deepEqual(await submit(),receipt);
  assert.equal((await b.run("delegations")).delegations[0].remaining,1);
  assert.equal((await a.run("remote-cancel",...target)).cancel,"released");
  assert.equal((await a.run("remote-operation",...target)).state,"cancelled");
  assert.equal((await b.run("operation","--id","remote-1")).state,"cancelled");
  await a.run("unpair","--peer",dest.nodeId);
  await assert.rejects(submit(),/REMOTE_UNAVAILABLE/);
});

test("程序错误、任务不同和重新配对后原授权不能用来取得旧回执或发起新采集",tls,async t=>{
  const {a,b,src,dest,grant}=await pair(t);
  const permission=await grant();
  const call = (action,extra={})=>{
    const common = {peer:dest.nodeId,program:dest.memberId,delegation:permission.id,task:"dev",id:"original"};
    const capture = action==="remote" ? {project:"monitor",resource:"console",action:"uart.capture",baud:"115200","ttl-ms":"50000"} : {};
    return a.run(action,...Object.entries({...common,...capture,...extra}).flatMap(([k,v])=>["--"+k,v]));
  };
  await assert.rejects(call("remote",{program:src.memberId}),/REMOTE_UNAVAILABLE/);
  const result = await call("remote");
  assert.equal(result.state,"running");
  await assert.rejects(call("remote-cancel",{task:"other"}),/DELEGATION_DENIED/);
  await assert.rejects(call("remote-operation",{delegation:dest.memberId}),/DELEGATION_DENIED/);
  assert.equal((await b.run("operation","--id","original")).state,"running");
  await call("remote-cancel");
  await a.run("unpair","--peer",dest.nodeId);
  await b.run("unpair","--peer",src.nodeId);
  await connect(a,b);
  await assert.rejects(call("remote-operation"),/DELEGATION_DENIED/);
  await assert.rejects(call("remote",{id:"new"}),/DELEGATION_DENIED/);
  assert.equal((await b.run("delegations")).delegations[0].remaining,1);
});

async function team(device,body) {
  const {node}=JSON.parse(await readFile(join(device.home,"runtime.json"),"utf8"));
  const token=await readFile(join(device.home,"team","control.token"),"utf8");
  const response=await fetch(node+"/v1/local",{method:"POST",redirect:"error",
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify(body)});
  assert.equal(response.status,200);
  return response.json();
}

test("三节点只向获批设备定向分块，缺块不完成，重复不扣次，第三方只能看到普通共享",tls,async t=>{
  const {a,b,src,dest,running}=await pair(t);
  const c=await station(t);
  await c.run("install",...components);
  running.push([c,await launch(c)]);
  await connect(c,b);
  for (let i=0;i<20;i++) {
    if ((await c.run("callers")).callers.some(row=>row.memberId===dest.ownerId)) break;
    if (i===19) assert.fail("第三个节点未收到团队根");
    await delay(250);
  }
  await c.run("register","--owner-name","第三方","--name","旁站");
  const bytes=Buffer.alloc(100000,0x53);
  bytes.write("PRIVATE-FIRMWARE-FIXTURE");
  const digest=createHash("sha256").update(bytes).digest("hex");
  const file=join(a.home,"selected.bin");
  await writeFile(file,bytes);
  const {delegation}=await b.run("delegate","--caller-node",src.nodeId,"--caller-member",src.ownerId,
    "--project","monitor","--task","dev","--resource","console","--action","artifact.receive",
    "--digest",digest,"--bytes",String(bytes.length),"--ttl-ms","120000","--max-ms","90000","--count","1");
  const target=["--peer",dest.nodeId,"--program",dest.memberId,"--delegation",delegation.id,
    "--task","dev","--id","private-upload","--project","monitor","--resource","console"];
  const put=index=>a.run("transfer",...target,"--file",file,"--part",String(index));
  const route={action:"programTransport",peer:dest.nodeId,program:dest.memberId};
  const {key}=await team(a,{...route,method:"send",request:{method:"put",id:"private-upload",taskId:"dev",
    project:"monitor",resource:"console",delegationId:delegation.id,digest,bytes:bytes.length,index:0,
    content:bytes.subarray(0,49152).toString("base64"),chunkDigest:"0".repeat(64)}});
  for (let i=0;i<40;i++) {
    const reply=await team(a,{...route,method:"poll",key});
    if (!reply.pending) { assert.equal(reply.result.status,403); break; }
    if (i===39) assert.fail("坏块没有收到拒绝回执");
    await delay(100);
  }
  assert.equal((await b.run("delegations")).delegations[0].remaining,1);
  const first=await put(2);
  assert.equal(first.state,"receiving");
  assert.deepEqual(first.missing,[0,1]);
  assert.deepEqual(await put(2),first);
  await writeFile(file,Buffer.alloc(bytes.length,0x54));
  await assert.rejects(put(1),/DELEGATION_DENIED|OPERATION_CONFLICT/);
  await writeFile(file,bytes);
  assert.deepEqual((await put(0)).missing,[1]);
  const done=await put(1);
  assert.equal(done.state,"succeeded");
  assert.equal(done.digest,digest);
  assert.equal(done.bytes,bytes.length);
  assert.deepEqual((await a.run("transfer-status",...target)),done);
  assert.equal((await b.run("delegations")).delegations[0].remaining,0);
  await assert.rejects(c.run("transfer-status",...target),/DELEGATION_DENIED/);
  await team(b,{action:"share",name:"public.txt",data:Buffer.from("public").toString("base64")});
  let snapshot;
  for (let i=0;i<35;i++) {
    snapshot=await team(c,{action:"snapshot"});
    if (snapshot.files.some(f=>f.name==="public.txt")) break;
    await delay(250);
  }
  assert.deepEqual(snapshot.files.map(f=>f.name),["public.txt"]);
  assert.doesNotMatch(JSON.stringify(snapshot),/private-upload|selected\.bin|PRIVATE-FIRMWARE-FIXTURE/);
  assert.ok(!JSON.stringify(snapshot).includes(digest));
});

test("任务经发起站只读远端已授权串口，按游标去重，撤销后禁止续读",tls,async t=>{
  const {a,b,dest,grant}=await pair(t);
  const permission=await grant();
  const target=["--peer",dest.nodeId,"--program",dest.memberId,"--delegation",permission.id,"--task","dev","--id","uart-remote"];
  await a.run("remote",...target,"--project","monitor","--resource","console","--action","uart.capture",
    "--baud","115200","--ttl-ms","58000");
  const get=await start(t,undefined,false,seedTasks,a.home);
  const link=task=>"/hardware/workspaces/"+task+"/"+dest.nodeId+"/"+dest.memberId;
  const path=link("dev")+"/uart";
  for (const task of ["dev","other"]) assert.equal((await get({method:"POST",headers:{"Content-Type":"application/json"}},link(task))).status,200);
  const list=await get({},path);
  assert.equal(list.status,200);
  assert.deepEqual((await list.json()).channels,[{id:"uart-remote",resource:"console",baud:115200}]);
  const read=cursor=>get({},path+"/uart-remote/"+cursor);
  const first=await (await read(0)).json();
  assert.equal(first.rows[0].text,"模拟启动\nFAULT 07\n");
  assert.ok(Number.isSafeInteger(first.clock.offsetMs) && first.clock.uncertaintyMs>=1);
  assert.equal((await (await read(first.cursor)).json()).rows.length,0);
  assert.equal((await get({},link("other")+"/uart/uart-remote/0")).status,404);
  const burst=Array.from({length:16},()=>read(first.cursor));
  const before=Date.now();
  assert.equal((await a.run("remote-operation",...target)).state,"running");
  assert.ok(Date.now()-before < 8000,"读取积压阻塞了状态查询");
  for (const response of await Promise.all(burst)) assert.equal(response.status,200);
  await b.run("revoke","--id",permission.id);
  assert.equal((await read(0)).status,404);
  assert.deepEqual((await (await get({},path)).json()).channels,[]);
  assert.equal((await b.run("operation","--id","uart-remote")).state,"cancelled");
});

test("离线撤权先阻止本机提交，设备站恢复后自动送达并在两端确认",tls,async t=>{
  const {a,b,dest,grant,running}=await pair(t);
  const permission=await grant();
  const target=["--peer",dest.nodeId,"--program",dest.memberId,"--delegation",permission.id,"--task","dev"];
  const bind=new URL((await b.run("network")).address).host;
  assert.match(bind,/^127\.0\.0\.1:\d+$/);
  const [,live]=running.pop();
  await b.run("stop");
  await live.exit;
  const pending=await a.run("remote-revoke",...target);
  assert.equal(pending.state,"pending");
  assert.equal(pending.delegationId,permission.id);
  const submit=()=>a.run("remote",...target,"--id","after-revoke","--project","monitor","--resource","console",
    "--action","uart.capture","--baud","115200","--ttl-ms","1000");
  await assert.rejects(submit(),/REVOCATION_PENDING/);
  running.push([b,await launch(b,bind)]);
  let revoked;
  for(let i=0;i<20;i++){
    revoked=(await b.run("delegations")).delegations[0].revokedAt;
    if(revoked) break;
    await delay(400);
  }
  assert.ok(revoked,"设备站没有收到挂起的撤权");
  const result=await a.run("remote-revoke",...target);
  assert.equal(result.state,"revoked");
  assert.equal(result.revokedAt,revoked);
  await assert.rejects(submit(),/DELEGATION_DENIED/);
});

function sequenceGrant(device,src,manifest,task="dev") {
  return new Promise((done,fail)=>{
    const proc=execFile(process.execPath,[...device.args("delegate"),"--caller-node",src.nodeId,"--caller-member",src.ownerId,
      "--project","monitor","--task",task,"--resource","console","--action","sequence",
      "--ttl-ms","120000","--max-ms","30000","--count",String(manifest.steps.length)],
    {windowsHide:true,timeout:15000},(err,out)=>err?fail(err):done(JSON.parse(out).delegation));
    proc.stdin.end(JSON.stringify(manifest)+"\n");
  });
}

test("已批准清单在发起站离线后续跑，重连原号只查结果，撤权阻止下一步",tls,async t=>{
  const {a,b,src,dest,running}=await pair(t);
  const plan=id=>({id,steps:[{id:id+"-1",action:"resource.reserve",ttlMs:4000},
    {id:id+"-2",action:"uart.capture",baud:115200,ttlMs:1000}]});
  const grant=await sequenceGrant(b,src,plan("planned"));
  const call=(grant,id,digest=grant.sequenceDigest)=>a.run("remote-sequence","--peer",dest.nodeId,"--program",dest.memberId,
    "--task","dev","--delegation",grant.id,"--id",id,"--digest",digest);
  assert.match(grant.sequenceDigest,/^[0-9a-f]{64}$/);
  await assert.rejects(call(grant,"planned","0".repeat(64)),/DELEGATION_DENIED/);
  assert.equal((await call(grant,"planned")).state,"running");
  const [,live]=running.shift();
  await a.run("stop");
  await live.exit;
  const query=id=>b.run("operation","--id",id);
  for(let i=0;i<20 && (await query("planned")).state==="running";i++) await delay(400);
  const completed=await query("planned");
  assert.equal(completed.state,"succeeded");
  assert.equal((await query("planned-2")).state,"succeeded");
  running.push([a,await launch(a)]);
  assert.deepEqual(await call(grant,"planned"),completed);
  assert.equal((await b.run("delegations")).delegations[0].remaining,0);
  const second=await sequenceGrant(b,src,plan("withdrawn"));
  await call(second,"withdrawn");
  await b.run("revoke","--id",second.id);
  await delay(4200);
  assert.equal((await query("withdrawn")).state,"cancelled");
  await assert.rejects(query("withdrawn-2"),/STATION_UNAVAILABLE/);
  assert.equal((await b.run("delegations")).delegations[0].remaining,1);
  const last=await sequenceGrant(b,src,plan("reboot"));
  const bind=new URL((await b.run("network")).address).host;
  await call(last,"reboot");
  const [,receiver]=running.shift();
  await b.run("stop");
  await receiver.exit;
  running.push([b,await launch(b,bind)]);
  assert.equal((await call(last,"reboot")).state,"interrupted");
  assert.equal((await query("reboot-1")).state,"interrupted");
  await assert.rejects(query("reboot-2"),/STATION_UNAVAILABLE/);
  assert.equal((await b.run("delegations")).delegations[0].remaining,1);
});

test("原任务绑定的 Agent 独立于所有者提交已核准清单，委派回到原任务",tls,async t=>{
  const {a,b,src,dest}=await pair(t);
  const agent=await a.run("agent","--name","实验助手");
  assert.notEqual(agent.memberId,src.ownerId);
  for(let i=0;i<20;i++) {
    if ((await b.run("callers")).callers.some(p=>p.memberId===agent.memberId && p.kind==="agent")) break;
    if (i===19) assert.fail("未同步实验助手");
    await delay(250);
  }
  const grant=await sequenceGrant(b,{...src,ownerId:agent.memberId},{id:"run-agent",
    steps:[{id:"agent-1",action:"resource.reserve",ttlMs:800}]});
  const target=["--peer",dest.nodeId,"--program",dest.memberId,"--delegation",grant.id,"--task","dev","--id","run-agent","--digest",grant.sequenceDigest];
  await assert.rejects(a.run("remote-sequence",...target),/DELEGATION_DENIED/);
  const assigned=await a.run("assign",...target,"--agent",agent.memberId);
  assert.equal(assigned.taskId,"dev");
  assert.equal(assigned.agentId,agent.memberId);
  assert.equal((await b.run("delegations")).delegations[0].remaining,1);
  const link="/hardware/workspaces/dev/"+dest.nodeId+"/"+dest.memberId;
  let data;
  const get=await start(t,undefined,false,async dir=>{
    data=dir;
    await seedTasks(dir);
  },a.home);
  assert.equal((await get({method:"POST",headers:{"Content-Type":"application/json"}},link)).status,200);
  const taskPath=join(data,"tasks","dev","state.json");
  const state=JSON.parse(await readFile(taskPath,"utf8"));
  await writeFile(taskPath,JSON.stringify({...state,status:"running",activeToolNames:["app_hardware"]}));
  await new Promise((done,fail)=>execFile(process.execPath,["tests/hardware-agent.mjs",a.home],{
    windowsHide:true,timeout:30000,env:{...process.env,YUNFENG_DATA_DIR:data,YUNFENG_RUNTIME_HOME:a.home,
      YUNFENG_AGENT_DIR:join(a.home,"test-agent"),HOME:a.home,USERPROFILE:a.home}
  },err=>err?fail(err):done()));
  const receipt=await b.run("operation","--id","run-agent");
  assert.equal(receipt.callerMemberId,agent.memberId);
  assert.equal(receipt.state,"succeeded");
  const result=await (await get({},link+"/operations")).json();
  assert.equal(result.items[0].id,"run-agent");
  assert.equal(result.items[0].state,"succeeded");
  assert.equal(result.items[0].taskId,"dev");
  assert.equal((await get({},link.replace("/dev/","/other/")+"/operations")).status,404);
  const science=await sequenceGrant(b,{...src,ownerId:agent.memberId},{id:"run-science",
    steps:[{id:"science-1",action:"resource.reserve",ttlMs:500}]},"other");
  await a.run("assign","--peer",dest.nodeId,"--program",dest.memberId,"--agent",agent.memberId,"--task","other",
    "--delegation",science.id,"--id","run-science","--digest",science.sequenceDigest);
  const other=link.replace("/dev/","/other/");
  await get({method:"POST",headers:{"Content-Type":"application/json"}},other);
  await new Promise((done,fail)=>execFile(process.execPath,["tests/hardware-research.mjs",a.home,science.sequenceDigest],{
    windowsHide:true,timeout:30000,env:{...process.env,YUNFENG_DATA_DIR:data,YUNFENG_RUNTIME_HOME:a.home,
      YUNFENG_AGENT_DIR:join(a.home,"test-agent"),HOME:a.home,USERPROFILE:a.home}
  },err=>err?fail(err):done()));
  assert.equal((await b.run("operation","--id","run-science")).callerMemberId,agent.memberId);
  assert.equal((await (await get({},other+"/operations")).json()).items[0].id,"run-science");
  assert.deepEqual((await (await get({},link+"/operations")).json()).items,result.items);
});

test("固件委托只接收指定工程配方的实际产物，错板或构建后替换不扣次",tls,async t=>{
  const {a,b,src,dest}=await pair(t);
  const {register,build}=await project(t,a);
  const config=await register();
  const manifest=await build("fw-01");
  await new Promise((done,fail)=>{
    const child=execFile(process.execPath,[...b.args("bind"),"--kind","board","--resource","target"],{windowsHide:true},
      err=>err?fail(err):done());
    child.stdin.end(JSON.stringify({identity:"FIXTURE-BOARD",location:"bay-1"})+"\n");
  });
  const grant=async board=>(await b.run("delegate","--caller-node",src.nodeId,"--caller-member",src.ownerId,
    "--project","test","--task","dev","--resource","target","--action","firmware.receive","--board",board,
    "--recipe",config.recipeDigest,"--ttl-ms","120000","--max-ms","60000","--count","2")).delegation;
  const deliver=(permission,id="fw-01")=>a.run("publish","--peer",dest.nodeId,"--program",dest.memberId,
    "--delegation",permission.id,"--project","test","--resource","target","--task","dev","--id",id);
  await assert.rejects(deliver(await grant("ESP32-S3")),/DELEGATION_DENIED/);
  const permission=await grant("STM32F407");
  const sent=await deliver(permission);
  assert.equal(sent.state,"succeeded");
  assert.equal(sent.manifest.revision,manifest.revision);
  assert.deepEqual(sent.manifest.files,manifest.files);
  assert.deepEqual(await deliver(permission),sent);
  await build("fw-02");
  await writeFile(join(a.home,"builds","test","task-dev","build-fw-02","boot.bin"),"replaced");
  await assert.rejects(deliver(permission,"fw-02"),/ARTIFACT_CHANGED/);
  assert.equal((await b.run("delegations")).delegations.find(g=>g.id===permission.id).remaining,1);
  const next=await build("fw-03");
  assert.equal((await deliver(permission,"fw-03")).manifest.marker,next.marker);
  assert.equal((await b.run("delegations")).delegations.find(g=>g.id===permission.id).remaining,0);
  const other=await grant("STM32F407");
  const route={action:"programTransport",peer:dest.nodeId,program:dest.memberId};
  const forged=Buffer.from("FW wrong");
  const digest=createHash("sha256").update(forged).digest("hex");
  const {key}=await team(a,{...route,method:"send",request:{method:"put",taskId:"dev",project:"test",
    resource:"target",id:"fw-bad",delegationId:other.id,bytes:forged.length,index:0,digest,chunkDigest:digest,
    content:forged.toString("base64"),manifest:{...sent.manifest,id:"fw-bad",marker:"FW fw-bad"}}});
  for (let i=0;i<40;i++) {
    const reply=await team(a,{...route,method:"poll",key});
    if (!reply.pending) { assert.equal(reply.result.body.state,"failed"); break; }
    if (i===39) assert.fail("错误镜像没有校验结果");
    await delay(150);
  }
});
