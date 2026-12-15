// 仅在临时 Git 工程调用测试构建命令，不接触设备。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { station } from "./station-fixture.mjs";

async function project(t) {
  const device=await station(t);
  const cwd=join(device.home,"example");
  await mkdir(cwd);
  const git=(...args)=>execFileSync("git",args,{cwd,windowsHide:true,encoding:"utf8"}).trim();
  git("init","--quiet");
  const program=join(cwd,"make.mjs");
  await writeFile(program,`import {writeFileSync} from "node:fs";
import {join} from "node:path";
writeFileSync(join(process.env.YUNFENG_BUILD_DIR,"boot.bin"),"FW "+process.env.YUNFENG_BUILD_ID);`);
  git("add","make.mjs");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--no-gpg-sign","-qm","test");
  const recipe={cwd,program:process.execPath,args:["make.mjs"],board:"STM32F407",marker:"FW {build}",
    files:[{name:"boot.bin",address:0x08000000}]};
  function register(spec=recipe) {
    return new Promise((done,fail)=>{
      const child=execFile(process.execPath,[...device.args("recipe"),"--project","test"],{windowsHide:true},
        (err,out)=>err?fail(err):done(JSON.parse(out)));
      child.stdin.end(JSON.stringify(spec)+"\n");
    });
  }
  const build=id=>device.run("build","--project","test","--task","dev","--id",id);
  return {device,program,cwd,recipe,register,build,git};
}

test("发起站登记构建命令，失败或命令未产出新固件时不回退到旧路径",async t=>{
  const {program,cwd,register,build,git}=await project(t);
  await register();
  const first=await build("b1");
  assert.equal(first.revision,git("rev-parse","HEAD"));
  assert.equal(first.marker,"FW b1");
  assert.equal(first.board,"STM32F407");
  assert.equal(first.state,"built");
  assert.deepEqual(first.files,[{name:"boot.bin",address:0x08000000,bytes:5,digest:createHash("sha256").update("FW b1").digest("hex")}]);
  await writeFile(join(cwd,"boot.bin"),"OLD");
  await writeFile(program,"process.exit(1)");
  await assert.rejects(build("b2"),/BUILD_FAILED/);
  await writeFile(program,"process.exit(0)");
  await assert.rejects(build("b3"),/MISSING_ARTIFACT/);
  await assert.rejects(build("b1"),/BUILD_EXISTS/);
});

test("多镜像绑定独立构建号、地址与摘要，禁止重叠和构建中修改源码",async t=>{
  const {program,register,recipe,build}=await project(t);
  const files=[{name:"boot.bin",address:0},{name:"partitions.bin",address:32768},{name:"app.bin",address:65536}];
  const spec={...recipe,board:"ESP32-S3",files};
  await assert.rejects(register({...spec,files:files.slice(1)}),/INVALID_RECIPE/);
  const make=`import {writeFileSync} from "node:fs";
import {join} from "node:path";
for(const file of ["boot.bin","partitions.bin","app.bin"]){
 const size=process.env.YUNFENG_BUILD_ID==="overlap"?40000:10;
 writeFileSync(join(process.env.YUNFENG_BUILD_DIR,file),process.env.YUNFENG_BUILD_ID.repeat(size));
}`;
  await writeFile(program,make);
  const config=await register(spec);
  await assert.rejects(build("overlap"),/IMAGE_RANGE/);
  const first=await build("one");
  const next=await build("two");
  assert.equal(first.recipeDigest,config.recipeDigest);
  assert.equal(first.files.length,3);
  assert.equal(next.changes,first.changes);
  assert.notEqual(first.files[2].digest,next.files[2].digest);
  assert.equal(next.marker,"FW two");
  assert.match(next.toolVersion,/^v\d/);
  await writeFile(program,make+'writeFileSync("generated-source.c","edited");');
  await assert.rejects(build("changed"),/SOURCE_CHANGED/);
});
