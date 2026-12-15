// 用本机模型协议替身观察选区授权边界和实际发出的字段。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { start, seedTasks } from "./hardware-server.mjs";

const clip = "55555555-5555-4555-8555-555555555555";
const root = "/hardware/workspaces/dev/diagnosis";
const selection = { evidenceId:clip, from:2, to:2, question:"启动异常的直接证据是什么？" };
const answer = { observed:"出现 FAULT 07", hypothesis:"可能处于自检阶段", unknown:"缺少错误码定义", verify:"核对固件日志表" };

async function fixture(t,gap=false) {
  const requests = [];
  const server = createServer(async (req,res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    requests.push(JSON.parse(data));
    const frame = (delta, finish_reason) => "data: " + JSON.stringify({ id:"stub",object:"chat.completion.chunk",
      created:0,model:"diag",choices:[{index:0,delta,finish_reason}] }) + "\n\n";
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    res.end(frame({role:"assistant",content:JSON.stringify(answer)},null) + frame({},"stop") + "data: [DONE]\n\n");
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = "http://127.0.0.1:"+server.address().port;
  let agentDir;
  async function configure(suffix) {
    const fixture = { api:"openai-completions", apiKey:"fixture-only", baseUrl:address+suffix,
      models:[{id:"diag",contextWindow:32000,maxTokens:4000}] };
    await writeFile(join(agentDir,"models.json"), JSON.stringify({providers:{fixture}}));
  }
  const get = await start(t,undefined,false,async dir => {
    await seedTasks(dir);
    agentDir = join(dir,"..","agent");
    await mkdir(agentDir,{recursive:true});
    await configure("/v1");
    const state = join(dir,"tasks","dev","state.json");
    const task = JSON.parse(await readFile(state,"utf8"));
    await writeFile(state,JSON.stringify({...task,model:{provider:"fixture",modelId:"diag"}}));
    const folder = join(dir,"tasks","dev","embedded","evidence");
    await mkdir(folder,{recursive:true});
    const raw = {id:clip,taskId:"dev",nodeId:"local",memberId:"station",operation:"read-1",version:1,
      resource:"console",label:"PRIVATE-LABEL",kind:"clip",decoder:"utf8-v1",createdAt:1,from:1,to:2,firstUs:1,lastUs:2,
      rows:[{seq:1,timeUs:1,text:"PRIVATE-ROW",hex:"01"},{seq:2,timeUs:2,text:"FAULT 07",hex:"4641554c54203037"}]};
    if(gap){
      const frame={canId:291,extended:false,deviceUs:10,dlc:2,rtr:false,dbc:{source:"PRIVATE.dbc",digest:"b".repeat(64),
        version:"PRIVATE-VERSION",signals:[{name:"Rate",value:-1,unit:"rpm"}]}};
      Object.assign(raw,{decoder:"can-v1",resource:"bus",to:4,lastUs:4,rows:[
        {seq:2,timeUs:2,text:"STD 123 [2] feff",frame},{seq:4,timeUs:4,text:"STD 123 [2] feff",frame}]});
    }
    const digest = createHash("sha256").update(JSON.stringify(raw)).digest("hex");
    await writeFile(join(folder,clip+".json"),JSON.stringify({...raw,digest}));
  });
  const post = (action,body,base=root) => get({method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify(body)},base+"/"+action);
  return { post, get, requests, configure };
}

test("选区必须先预览，未确认的片段、跨任务、扩大的范围和撤回后均不能进入模型", async t => {
  const { post, requests } = await fixture(t);
  assert.equal((await post("ask",selection)).status,403);
  const preview = await (await post("preview",selection)).json();
  assert.equal(preview.provider,"fixture");
  assert.equal(preview.modelId,"diag");
  assert.match(JSON.stringify(preview.payload),/FAULT 07/);
  assert.doesNotMatch(JSON.stringify(preview),/PRIVATE|4641554c|fixture-only/);
  const approval = { ...selection, ticket:preview.ticket, approved:true };
  assert.equal((await post("ask",{...approval,approved:false})).status,403);
  assert.equal((await post("ask",approval,root.replace("/dev/","/other/"))).status,403);
  assert.equal((await post("ask",{...approval,from:1})).status,403);
  assert.equal((await post("revoke",{ticket:preview.ticket})).status,200);
  assert.equal((await post("ask",approval)).status,403);
  assert.equal(requests.length,0);
});

test("只发预览片段一次，回答保留原任务引用且服务地址变更需要重新预览", async t => {
  const { post, requests, configure, get } = await fixture(t);
  const preview = await (await post("preview",selection)).json();
  const approval = { ...selection, ticket:preview.ticket, approved:true };
  await configure("/changed");
  assert.equal((await post("ask",approval)).status,403);
  assert.equal(requests.length,0);
  const renewed = await (await post("preview",selection)).json();
  approval.ticket = renewed.ticket;
  const sent = await Promise.all([post("ask",approval),post("ask",approval)]);
  assert.deepEqual(sent.map(item => item.status).sort(),[200,403]);
  const result = await sent.find(item => item.ok).json();
  assert.equal(requests.length,1);
  assert.deepEqual(result.answer,answer);
  assert.deepEqual(result.citation,renewed.citation);
  assert.equal(result.citation.from,2);
  assert.equal(result.citation.operation,"read-1");
  assert.deepEqual(JSON.parse(requests[0].messages.find(m=>m.role==="user").content),renewed.payload);
  assert.doesNotMatch(JSON.stringify(requests),/PRIVATE|4641554c|proof-run/);
  assert.ok(!requests[0].tools?.length);
  assert.equal((await post("ask",approval)).status,403);
  assert.deepEqual(await (await get({},root+"/history")).json(),{items:[result]});
  assert.deepEqual(await (await get({},root.replace("/dev/","/other/")+"/history")).json(),{items:[]});
});

test("缺批时只显示可核验的观测，模型预览含选中信号但不含 DBC 文件名",async t=>{
  const {post,requests}=await fixture(t,true);
  const input={...selection,to:4,question:"缺批期间发生了什么？"};
  const preview=await (await post("preview",input)).json();
  assert.equal(preview.payload.missing,1);
  assert.deepEqual(preview.payload.rows[0].signals,[{name:"Rate",value:-1,unit:"rpm"}]);
  const result=await (await post("ask",{...input,approved:true,ticket:preview.ticket})).json();
  assert.equal(result.citation.resource,"bus");
  assert.match(result.answer.unknown,/缺失 1 批/);
  assert.doesNotMatch(result.answer.observed,/FAULT/);
  assert.deepEqual(JSON.parse(requests[0].messages.find(m=>m.role==="user").content),preview.payload);
  assert.doesNotMatch(JSON.stringify(requests),/PRIVATE/);
});
