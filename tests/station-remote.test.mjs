// 同机两个真实团队节点通过直接配对 TLS 委派，仅连接示例驱动。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { test } from "node:test";
import { execFile } from "node:child_process";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { components, ext, launch, station } from "./station-fixture.mjs";

const tls = {skip:process.platform!=="win32" || process.env.YUNFENG_TEST_STATION_TLS!=="1", timeout:160000};

function confirm(device,session) {
  return new Promise((done,fail)=>{
    const proc=execFile(process.execPath,[...device.args("confirm"),"--session",session.id],
      {windowsHide:true,timeout:15000},error=>error?fail(error):done());
    proc.stdin.end(session.code+"\n");
  });
}

async function connect(a,b) {
  const {address}=await b.run("network");
  const {pairings:[first]}=await a.run("pair","--address",address);
  const {pairings:[second]}=await b.run("pairings");
  assert.ok(first.code && first.id===second.id && first.code===second.code);
  await confirm(a,first);
  await confirm(b,second);
  for (let n=0;n<15;n++) {
    if ((await a.run("network")).trusted.some(p=>p.id===first.peerId)
      && (await b.run("network")).trusted.some(p=>p.id===second.peerId)) return;
    await delay(150);
  }
  assert.fail("未建立直接信任");
}

async function pair(t) {
  const running=[];
  t.after(async()=>{
    for (const [device,live] of running) {
      await device.run("stop");
      await live.exit;
    }
  });
  const a=await station(t),b=await station(t);
  for (const device of [a,b]) {
    await device.run("install",...components.slice(0,-1),resolve("hardware-service/target/debug/examples/uart_fixture"+ext));
    running.push([device,await launch(device)]);
  }
  const dest=await b.run("register","--owner-name","台架所有者","--name","试验站");
  await b.run("bind","--kind","uart","--resource","console","--port","COM9");
  await connect(a,b);
  let ready=false;
  for (let n=0;n<20;n++) {
    const state=await a.run("callers");
    if (state.callers.some(p=>p.memberId===dest.ownerId && p.nodeId===dest.nodeId)) { ready=true; break; }
    if (n===19) assert.fail("发起机未同步到设备所有者 "+JSON.stringify(state));
    await delay(350);
  }
  assert.ok(ready);
  const src=await a.run("register","--owner-name","发起者","--name","研发站");
  const grant=async()=>{
    for(let i=0;i<12;i++){
      try {
        const result=await b.run("delegate","--caller-node",src.nodeId,"--caller-member",src.ownerId,
          "--project","monitor","--task","dev","--resource","console","--action","uart.capture",
          "--baud","115200","--ttl-ms","120000","--max-ms","60000","--count","2");
        return result.delegation;
      } catch(error){ if(i===11 || !String(error).includes("DELEGATION_DENIED")) throw error; }
      await delay(250);
    }
  };
  return {a,b,src,dest,grant};
}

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
