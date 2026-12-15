// 通过回环配对站点验证收件、写入与结果查询，外部工具仅为测试程序。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join,resolve } from "node:path";
import { writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { start,seedTasks } from "./hardware-server.mjs";
import { pair,tls } from "./station-pair.mjs";
import { project } from "./firmware-fixture.mjs";

async function setup(t,esp=false,baud=230400) {
  const {a,b,src,dest}=await pair(t);
  const {register,build,recipe,program,git}=await project(t,a);
  const board=esp?"ESP32-S3":"STM32F407";
  if(esp) {
    recipe.board=board;
    recipe.files=[0,32768,65536].map((address,i)=>({address,name:"part"+i+".bin"}));
    await writeFile(program,`import {writeFileSync} from "node:fs";import {join} from "node:path";
for(let i=0;i<3;i++) writeFileSync(join(process.env.YUNFENG_BUILD_DIR,"part"+i+".bin"),"FW "+process.env.YUNFENG_BUILD_ID);`);
    git("add","make.mjs");
  }
  const config=await register();
  const input=(args,body)=>new Promise((done,fail)=>{
    const child=execFile(process.execPath,[...b.args(args[0]),...args.slice(1)],{windowsHide:true},
      (err,out)=>err?fail(err):done(JSON.parse(out)));
    child.stdin.end(JSON.stringify(body)+"\n");
  });
  await input(["bind","--kind","board","--resource","target"],{identity:"FIXTURE-BOARD",location:"bay-1"});
  await input(["bind","--kind","probe","--resource","swd"],{identity:"12345678",location:"bay-1"});
  const profile={board,capacity:1048576,serial:"12345678",uid:"1".repeat(24),interface:"swd",uart:"console",
    baud,addresses:[0x08000000],tool:resolve("hardware-service/target/debug/examples/tool_fixture.exe")};
  if(esp) {
    delete profile.serial;
    Object.assign(profile,{uid:"11:22:33:44:55:66",interface:"console",addresses:recipe.files.map(f=>f.address)});
  }
  const summary=await input(["profile","--resource","target"],profile);
  assert.deepEqual(summary,{resource:"target",board});
  const grant=async action=>(await b.run("delegate","--caller-node",src.nodeId,"--caller-member",src.ownerId,
    "--project","test","--task","dev","--resource","target","--action",action,"--board",board,
    "--recipe",config.recipeDigest,"--ttl-ms","180000","--max-ms","60000","--count","2")).delegation;
  const call=(cmd,g,id,...args)=>a.run(cmd,"--peer",dest.nodeId,"--program",dest.memberId,
    "--delegation",g.id,"--task","dev","--id",id,...args);
  const target=["--project","test","--resource","target"];
  const receive=await grant("firmware.receive"),write=await grant("firmware.flash");
  const publish=async id=>{await build(id);return call("publish",receive,id,...target);};
  const flash=(g,id,buildId)=>call("flash",g,id,...target,"--build",buildId);
  const result=async id=>{
    for(let i=0;i<20;i++){
      const status=await call("remote-operation",write,id);
      if(status.state!=="dispatching") return status;
      await delay(200);
    }
    assert.fail("没有烧录回执");
  };
  const capture=async()=>{
    const g=await b.run("delegate","--caller-node",src.nodeId,"--caller-member",src.ownerId,
      "--project","test","--task","dev","--resource","console","--action","uart.capture","--baud","115200",
      "--ttl-ms","180000","--max-ms","120000","--count","1");
    return call("remote",g.delegation,"listen","--project","test","--resource","console","--action","uart.capture",
      "--baud","115200","--ttl-ms","120000");
  };
  return {a,b,dest,flash,receive,write,publish,result,call,target,capture};
}
test("收件不能写板，烧录按独立授权扣次并复验存储内容",tls,async t=>{
  const {b,flash,receive,write,publish,result}=await setup(t);
  const sent=await publish("fw-01");
  await assert.rejects(flash(receive,"write-1","fw-01"),/DELEGATION_DENIED/);
  await assert.rejects(flash(write,"write-1","missing"),/DELEGATION_DENIED/);
  await flash(write,"write-1","fw-01");
  const done=await result("write-1");
  assert.equal(done.state,"succeeded",JSON.stringify(done));
  assert.equal(done.verified,true);
  assert.equal(done.boot.state,"passed");
  assert.equal(done.boot.resource,"console");
  assert.equal(done.boot.seq,1);
  assert.equal(done.digest,sent.digest);
  assert.deepEqual(await flash(write,"write-1","fw-01"),done);
  await assert.rejects(flash(write,"write-1","fw-02"),/OPERATION_CONFLICT/);
  await publish("fw-02");
  await writeFile(join(b.home,"artifacts",receive.id,"build-fw-02","0"),"FW wrong");
  await assert.rejects(flash(write,"write-2","fw-02"),/DELEGATION_DENIED/);
  assert.equal((await b.run("delegations")).delegations.find(g=>g.id===write.id).remaining,1);
});

test("S3 交接同任务的串口并以新操作恢复采集，保留间断",tls,async t=>{
  const {b,flash,write,publish,result,capture}=await setup(t,true);
  assert.equal((await publish("fw-01")).state,"succeeded");
  assert.equal((await capture()).state,"running");
  await flash(write,"write-1","fw-01");
  const done=await result("write-1");
  assert.equal(done.state,"succeeded",JSON.stringify(done));
  assert.equal(done.gap.from,"listen");
  assert.equal(done.boot.state,"passed");
  assert.equal((await b.run("operation","--id",done.gap.resumeId)).state,"running");
  assert.equal((await b.run("operation","--id","listen")).cancel,"released");
  await publish("fw-02");
  await flash(write,"write-2","fw-02");
  const mismatch=await result("write-2");
  assert.equal(mismatch.verified,true);
  assert.equal(mismatch.boot.state,"failed");
});

test("只有无版本启动日志时不能通过启动验收",tls,async t=>{
  const {flash,write,publish,result}=await setup(t,false,115200);
  await publish("fw-01");
  await flash(write,"write-1","fw-01");
  const done=await result("write-1");
  assert.equal(done.verified,true);
  assert.equal(done.boot.state,"unverified");
});

test("自动迭代每轮重新构建并串联定向传输、写入和启动，耗尽后停止",tls,async t=>{
  const {a,b,dest,call,target,receive,write}=await setup(t,false,460800);
  const run=n=>call("iterate",write,"write-"+n,...target,"--build","fw-0"+n,"--receive",receive.id);
  const one=await run(1);
  assert.equal(one.boot.state,"passed");
  assert.equal(one.buildId,"fw-01");
  await assert.rejects(run(1),/BUILD_EXISTS/);
  const two=await run(2);
  assert.equal(two.boot.state,"passed");
  assert.equal(two.buildId,"fw-02");
  assert.notEqual(one.digest,two.digest);
  await assert.rejects(run(3),/DELEGATION_DENIED/);
  await assert.rejects(b.run("operation","--id","write-3"));
  const get=await start(t,undefined,false,seedTasks,a.home);
  for(const task of ["dev","other"]){
    const path="/hardware/workspaces/"+task+"/"+dest.nodeId+"/"+dest.memberId;
    assert.equal((await get({method:"POST",headers:{"Content-Type":"application/json"}},path)).status,200);
    const {items}=await (await get({},path+"/operations")).json();
    if(task==="other"){assert.deepEqual(items,[]);continue;}
    assert.deepEqual(items.map(item=>item.buildId),["fw-02","fw-01"]);
    assert.equal(items[0].boot.state,"passed");
    assert.equal(items[0].digest,two.digest);
    assert.ok(items[0].boot.clockId);
    assert.equal(items[0].delegationId,undefined);
  }
});
