// 双站经任务公开入口读取授权的经典 CAN，使用示例驱动。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import test from "node:test";
import assert from "node:assert/strict";
import { start, seedTasks } from "./hardware-server.mjs";
import { pair,tls } from "./station-pair.mjs";

test("经典 CAN 按设备号绑定，任务按帧类型读取并在撤权后停止",tls,async t=>{
  const {a,b,src,dest}=await pair(t);
  assert.equal((await b.run("adapters")).adapters[0].deviceId,42);
  await b.run("bind","--kind","pcan","--device-id","42","--resource","bus");
  const {delegation}=await b.run("delegate","--caller-node",src.nodeId,"--caller-member",src.ownerId,
    "--project","monitor","--task","dev","--resource","bus","--action","can.capture","--bitrate","500000",
    "--ttl-ms","120000","--max-ms","60000","--count","1");
  const args=["--peer",dest.nodeId,"--program",dest.memberId,"--delegation",delegation.id,"--task","dev","--id","frames",
    "--resource","bus","--project","monitor","--action","can.capture","--ttl-ms","58000"];
  await assert.rejects(a.run("remote",...args,"--bitrate","125000"),/DELEGATION_DENIED/);
  assert.equal((await a.run("remote",...args,"--bitrate","500000")).state,"running");
  const get=await start(t,undefined,false,seedTasks,a.home);
  const path="/hardware/workspaces/dev/"+dest.nodeId+"/"+dest.memberId;
  assert.equal((await get({method:"POST",headers:{"Content-Type":"application/json"}},path)).status,200);
  const list=await (await get({},path+"/uart")).json();
  assert.deepEqual(list.channels,[{id:"frames",resource:"bus",kind:"can",baud:500000}]);
  const read=()=>get({},path+"/uart/frames/0");
  const first=await (await read()).json();
  assert.deepEqual(first.rows.map(r=>[r.frame.canId,r.frame.extended,r.hex]),[[291,false,"feff"],[291,true,"0100"]]);
  assert.equal(first.rows[0].frame.deviceUs,101);
  const clip=await get({method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({from:1,to:2,label:"总线异常"})},path+"/uart/frames/clips");
  assert.equal((await clip.json()).decoder,"can-v1");
  await b.run("revoke","--id",delegation.id);
  assert.equal((await read()).status,404);
});
