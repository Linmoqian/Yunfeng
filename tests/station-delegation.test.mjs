// 设备所有者签发、撤销和查询受限委托，使用隔离团队与示例串口。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { test } from "node:test";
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
