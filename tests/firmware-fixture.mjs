// 生成隔离的 Git 固件工程，复用已启动的发起站。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { execFile, execFileSync } from "node:child_process";
import { join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { station } from "./station-fixture.mjs";

export async function project(t,caller) {
  const device=caller??await station(t);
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
