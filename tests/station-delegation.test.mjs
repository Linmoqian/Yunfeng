// 设备所有者签发、撤销和查询受限委托，使用隔离团队与示例串口。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { test } from "node:test";
import { execFile } from "node:child_process";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { components, ext, launch, station } from "./station-fixture.mjs";

async function initialized(t) {
  let live;
  t.after(async () => { if (live) { await device.run("stop"); await live.exit; } });
  const device = await station(t);
  await device.run("install", ...components.slice(0,-1),resolve("hardware-service/target/debug/examples/uart_fixture"+ext));
  live = await launch(device);
  const ids = await device.run("register","--owner-name","台架所有者","--name","串口服务");
  await device.run("bind","--resource","console","--kind","uart","--port","COM9");
  const grant = (extra={}) => {
    const fields = { "caller-node":ids.nodeId,"caller-member":ids.ownerId,project:"monitor",task:"dev",
      resource:"console",action:"uart.capture",baud:"115200","ttl-ms":"120000","max-ms":"30000",count:"2",...extra };
    return device.run("delegate",...Object.entries(fields).flatMap(([key,value])=>["--"+key,value]));
  };
  return { ...device, ids, grant, async restart() {
    await device.run("stop");
    await live.exit;
    live=undefined;
    live=await launch(device);
  } };
}

const windows = { skip:process.platform!=="win32",timeout:120000 };
test("只允许所有者为有效成员和已绑定设备签发委托，重启后查询及撤销均可核实",windows, async t => {
  const { ids,run,grant,restart } = await initialized(t);
  const receipt = await grant();
  assert.equal(receipt.memberId,ids.memberId);
  assert.equal(receipt.nodeId,ids.nodeId);
  const { delegation } = receipt;
  assert.equal(delegation.callerMemberId,ids.ownerId);
  assert.equal(delegation.callerNodeId,ids.nodeId);
  assert.equal(delegation.project,"monitor");
  assert.equal(delegation.taskId,"dev");
  assert.equal(delegation.action,"uart.capture");
  assert.equal(delegation.resource,"console");
  assert.equal(delegation.remaining,2);
  assert.equal(delegation.maxMs,30000);
  assert.equal(delegation.baud,115200);
  assert.equal(delegation.revokedAt,null);
  assert.doesNotMatch(JSON.stringify(receipt),/fingerprint|physical|generation|token/i);
  for (const bad of [{"caller-member":"cccccccc-cccc-4ccc-8ccc-cccccccccccc"},
    {"caller-node":"dddddddd-dddd-4ddd-8ddd-dddddddddddd"},{resource:"other"},{action:"shell"},{count:"0"}]) {
    await assert.rejects(grant(bad),/DELEGATION_DENIED/);
  }
  await restart();
  assert.deepEqual((await run("delegations")).delegations,[delegation]);
  await run("disable");
  await assert.rejects(grant(),/DELEGATION_DENIED/);
  const revoke = () => run("revoke","--id",delegation.id);
  const revoked = (await revoke()).delegation;
  assert.ok(revoked.revokedAt >= delegation.createdAt);
  assert.deepEqual((await revoke()).delegation,revoked);
  assert.deepEqual((await run("delegations")).delegations,[revoked]);
});

function invoke(run, delegation, extra={}) {
  const fields = {delegation:delegation.id,project:"monitor",task:"dev",resource:"console",id:"read-1",
    action:"uart.capture",baud:"115200","ttl-ms":"12000",...extra};
  return run("invoke", ...Object.entries(fields).flatMap(([key,value])=>["--"+key,value]));
}

test("本机受托调用逐项复核范围，拒绝不扣次，撤销后不能开始下一次采集",windows, async t => {
  const {run,grant,ids}=await initialized(t);
  const {delegation}=await grant();
  const call = args=>invoke(run,delegation,args);
  for (const mismatch of [{task:"other"},{project:"other"},{resource:"missing"},{action:"other"},{baud:"9600"},
    {"ttl-ms":"31000"},{delegation:ids.memberId}]) {
    await assert.rejects(call(mismatch),/DELEGATION_DENIED/);
  }
  assert.equal((await run("delegations")).delegations[0].remaining,2);
  const receipt = await call();
  assert.equal(receipt.delegationId,delegation.id);
  assert.equal(receipt.project,"monitor");
  assert.equal(receipt.callerMemberId,ids.ownerId);
  assert.equal(receipt.state,"running");
  assert.equal((await run("read","--id","read-1","--task","dev")).rows.length,1);
  await run("cancel","--id","read-1");
  await run("revoke","--id",delegation.id);
  await assert.rejects(call({id:"read-2"}),/DELEGATION_DENIED/);
  assert.equal((await run("delegations")).delegations[0].remaining,1);
});

test("并发重试按原号只扣一次，末次竞争只接受一个新号，重启后按原回执查询",windows,async t=>{
  const {run,grant,restart}=await initialized(t);
  const {delegation}=await grant();
  const call = args=>invoke(run,delegation,args);
  const left = async () => (await run("delegations")).delegations.find(row=>row.id===delegation.id).remaining;
  const batch = await Promise.all([call(),call(),call()]);
  assert.equal(new Set(batch.map(row=>row.createdAt)).size,1);
  assert.equal(await left(),1);
  await assert.rejects(call({baud:"9600"}),/OPERATION_CONFLICT/);
  assert.equal(await left(),1);
  await run("cancel","--id","read-1");
  const race = await Promise.allSettled([call({id:"second"}),call({id:"third"})]);
  assert.equal(race.filter(row=>row.status==="fulfilled").length,1);
  const accepted = race.find(row=>row.status==="fulfilled").value;
  assert.equal(accepted.state,"running");
  assert.match(String(race.find(row=>row.status==="rejected").reason),/DELEGATION_DENIED/);
  assert.equal(await left(),0);
  await restart();
  assert.equal((await call({id:accepted.id})).state,"interrupted");
  assert.equal((await call()).state,"cancelled");
  assert.equal(await left(),0);
  await assert.rejects(call({id:"after"}),/DELEGATION_DENIED/);
  const limited=await grant({"ttl-ms":"300","max-ms":"250"});
  await new Promise(done=>setTimeout(done,350));
  await assert.rejects(invoke(run,limited.delegation,{id:"expired","ttl-ms":"100"}),/DELEGATION_DENIED/);
});

function command(device,action,fields,body) {
  return new Promise((done,fail)=>{
    const args = Object.entries(fields).flatMap(([key,value])=>["--"+key,value]);
    const proc = execFile(process.execPath,[...device.args(action),...args],{windowsHide:true,timeout:15000},
      (err,out,stderr)=>err ? fail(Error(stderr)) : done(JSON.parse(out)));
    proc.stdin.on("error",()=>{});
    proc.stdin.end(JSON.stringify(body)+"\n");
  });
}

test("单次发送模板只允许相同接口、速率和字节，预检不扣次也不开始物理操作",windows,async t=>{
  const device=await initialized(t);
  const {nodeId,ownerId}=device.ids;
  const fields={action:"uart.send",resource:"console",task:"dev",project:"monitor"};
  const scope={"caller-node":nodeId,"caller-member":ownerId,"ttl-ms":"90000","max-ms":"5000",count:"1"};
  const content={baud:115200,hex:"4142430a"};
  const {delegation}=await command(device,"delegate",{...fields,...scope},content);
  assert.match(delegation.templateDigest,/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(delegation),/4142430a/i);
  const check=(value,extra={})=>command(device,"check-send",{...fields,delegation:delegation.id,...extra},value);
  const result=await check({...content,hex:"4142430A"});
  assert.equal(result.matched,true);
  assert.equal(result.executed,false);
  assert.equal(result.remaining,1);
  for (const input of [{hex:"4142430b"},{hex:"414243"},{baud:9600},{interval:1}]) {
    await assert.rejects(check({...content,...input}),/DELEGATION_DENIED/);
  }
  await assert.rejects(check(content,{action:"can.send"}),/DELEGATION_DENIED/);
  await assert.rejects(check(content,{project:"other"}),/DELEGATION_DENIED/);
  assert.equal((await device.run("delegations")).delegations[0].remaining,1);
  await device.run("revoke","--id",delegation.id);
  await assert.rejects(check(content),/DELEGATION_DENIED/);
});

test("经典CAN模板区分标准和扩展帧，拒绝越界标识、超长数据和错误适配器类型",windows,async t=>{
  const device=await initialized(t);
  await command(device,"bind",{resource:"bus",kind:"pcan"},{identity:"adapter-demo",location:"test-only"});
  const {nodeId,ownerId}=device.ids;
  const fields={action:"can.send",resource:"bus",task:"dev",project:"monitor"};
  const scope={"caller-node":nodeId,"caller-member":ownerId,"ttl-ms":"90000","max-ms":"5000",count:"1"};
  const content={bitrate:500000,extended:false,canId:291,hex:"0102"};
  const grant=(template,extra={})=>command(device,"delegate",{...scope,...fields,...extra},template);
  const {delegation}=await grant(content);
  const check=extra=>command(device,"check-send",{...fields,delegation:delegation.id},{...content,...extra});
  assert.equal((await check({})).matched,true);
  for (const change of [{extended:true},{canId:292},{bitrate:250000},{hex:"01"},{period:100}]) {
    await assert.rejects(check(change),/DELEGATION_DENIED/);
  }
  for (const bad of [{canId:2048},{extended:true,canId:536870912},{hex:"00".repeat(9)},{fd:true},{hex:"00f"}]) {
    await assert.rejects(grant({...content,...bad}),/DELEGATION_DENIED/);
  }
  await assert.rejects(grant(content,{resource:"console"}),/DELEGATION_DENIED/);
  const result=await grant({...content,extended:true,canId:536870911});
  assert.notEqual(result.delegation.templateDigest,delegation.templateDigest);
});
