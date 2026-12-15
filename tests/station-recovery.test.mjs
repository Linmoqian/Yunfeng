// 只针对临时测试进程注入驱动退出，核验站点重启后的公开回执与凭据。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { join,resolve } from "node:path";
import { components,ext,launch,station } from "./station-fixture.mjs";

test("驱动在下发途中退出保留未知，站点重启后旧管理凭据拒绝且不重放",{
  skip:process.platform!=="win32",timeout:100000
},async t=>{
  let device,live;
  t.after(async()=>{if(live){await device.run("stop");await live.exit;}});
  device=await station(t);
  await device.run("install",...components.slice(0,-1),resolve("hardware-service/target/debug/examples/uart_fixture"+ext));
  live=await launch(device);
  const token=await readFile(join(device.home,"station.token"),"utf8");
  await device.run("register","--owner-name","测试人员","--name","实验站");
  await device.run("bind","--kind","uart","--resource","test","--port","COM9");
  const request=()=>device.run("capture","--id","lost","--task","dev","--resource","test","--baud","123456","--ttl-ms","60000");
  const receipt=await request();
  assert.equal(receipt.state,"unknown");
  await device.run("stop");
  await live.exit;
  live=undefined;
  live=await launch(device);
  const {server}=JSON.parse(await readFile(join(device.home,"runtime.json"),"utf8"));
  const old=await fetch(server+"/api/hardware/operations/lost",{headers:{Authorization:"Bearer "+token}});
  assert.equal(old.status,403);
  assert.deepEqual(await request(),receipt);
  assert.deepEqual(await device.run("operation","--id","lost"),receipt);
  assert.equal((await device.run("cancel","--id","lost")).cancel,"unknown");
});
