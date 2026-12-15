// 只在回环地址响应诊断请求，记录送入模型的消息。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { seedTasks } from "./hardware-server.mjs";

export const answer = { observed:"出现 FAULT 07", hypothesis:"可能处于自检阶段", unknown:"缺少错误码定义", verify:"核对固件日志表" };

export async function modelStub(t) {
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
  async function seed(dir) {
    await seedTasks(dir);
    agentDir = join(dir,"..","agent");
    await mkdir(agentDir,{recursive:true});
    await configure("/v1");
    const state = join(dir,"tasks","dev","state.json");
    const task = JSON.parse(await readFile(state,"utf8"));
    await writeFile(state,JSON.stringify({...task,model:{provider:"fixture",modelId:"diag"}}));
  }
  return {requests,configure,seed};
}
