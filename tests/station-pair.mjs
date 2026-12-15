// 在同机回环地址配对独立的团队节点，并等待双方成员同步。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { components, ext, launch, station } from "./station-fixture.mjs";

export const tls = {skip:process.platform!=="win32" || process.env.YUNFENG_TEST_STATION_TLS!=="1", timeout:160000};

function confirm(device,session) {
  return new Promise((done,fail)=>{
    const proc=execFile(process.execPath,[...device.args("confirm"),"--session",session.id],
      {windowsHide:true,timeout:15000},error=>error?fail(error):done());
    proc.stdin.end(session.code+"\n");
  });
}

export async function connect(a,b) {
  const {address}=await b.run("network");
  const pending = await a.run("pair","--address",address);
  const first = pending.pairings.find(item=>!item.confirmed);
  const second = (await b.run("pairings")).pairings.find(item=>item.id===first.id);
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

export async function pair(t) {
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
  for(let n=0;n<20;n++) {
    if ((await b.run("callers")).callers.some(p=>p.memberId===src.ownerId && p.nodeId===src.nodeId)) break;
    if (n===19) assert.fail("设备站未同步到发起成员");
    await delay(250);
  }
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
  return {a,b,src,dest,grant,running};
}
