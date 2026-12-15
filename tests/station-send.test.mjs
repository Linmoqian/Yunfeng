// 使用隔离的硬件替身验证跨站两类单次发送，禁止接入物理驱动。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { pair,tls } from "./station-pair.mjs";

function command(device,action,params,body) {
  return new Promise((done,fail)=>{
    const args=Object.entries(params).flatMap(([k,v])=>["--"+k,v]);
    const child=execFile(process.execPath,[...device.args(action),...args],{windowsHide:true,timeout:20000},
      (err,out,stderr)=>err?fail(Error(stderr)):done(JSON.parse(out)));
    child.stdin.on("error",()=>{});
    child.stdin.end(JSON.stringify(body)+"\n");
  });
}
test("单次发送只能消耗匹配的模板，原号重取且不推断总线对端已收到",tls,async t=>{
  const {a,b,src,dest}=await pair(t);
  await b.run("bind","--kind","pcan","--resource","bus","--device-id","42");
  for(const can of [false,true]){
    const template=can?{extended:false,bitrate:500000,canId:291,hex:"0102"}:{baud:115200,hex:"4142"};
    const args={action:can?"can.send":"uart.send",resource:can?"bus":"console",project:"test",task:"dev"};
    const {delegation}=await command(b,"delegate",{...args,"caller-node":src.nodeId,"caller-member":src.ownerId,
      "ttl-ms":"120000","max-ms":"5000",count:"1"},template);
    const send=(extra={},id="tx-"+args.resource)=>command(a,"send",{...args,peer:dest.nodeId,program:dest.memberId,
      delegation:delegation.id,id},{...template,...extra});
    await assert.rejects(send({hex:"00"}),/DELEGATION_DENIED/);
    await assert.rejects(send({interval:20}),/DELEGATION_DENIED/);
    const receipt=await send();
    assert.equal(receipt.state,"succeeded",JSON.stringify(receipt));
    assert.equal(receipt.driverAccepted,true);
    assert.equal(receipt.reception,"unverified");
    if(can)assert.equal(receipt.listeningRestored,true);
    assert.deepEqual(await send(),receipt);
    assert.ok(!JSON.stringify(receipt).includes('"hex"'));
    await assert.rejects(send({},"twice-"+args.resource),/DELEGATION_DENIED/);
  }
});
