// 生物工作台 · 只访问本任务摘要命名的缓存，分块提交完成后再发布
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import {appendFileSync,closeSync,existsSync,mkdirSync,openSync,readFileSync,readSync,renameSync,statSync,writeFileSync} from "node:fs"
import {createHash} from "node:crypto"
import {join} from "node:path"
const block=65536
export function chunk(dir:string,input:Record<string,unknown>){
 const {action,bioBlob,offset,data,size}=input
 if(typeof bioBlob!=="string"||!/^[0-9a-f]{64}$/.test(bioBlob)||typeof offset!=="number"
   ||!Number.isSafeInteger(offset)||offset<0||offset%block)throw Error("缓存引用或偏移无效")
 const file=join(dir,bioBlob)
 if(action==="read_chunk"){
   const total=statSync(file).size
   if(offset>=total)throw Error("分块越界")
   const fd=openSync(file,"r")
   try{
     const part=Buffer.alloc(Math.min(block,total-offset))
     if(readSync(fd,part,0,part.length,offset)!==part.length)throw Error("分块不完整")
     return {data:part.toString("base64"),size:total,complete:offset+part.length===total}
   }finally{closeSync(fd)}
 }
 if(action!=="put_chunk"||typeof size!=="number"||!Number.isSafeInteger(size)||size>128*1024*1024||size<=offset
   ||typeof data!=="string"||data.length>87384)throw Error("分块参数无效")
 if(existsSync(file)&&statSync(file).size===size&&offset===0&&createHash("sha256").update(readFileSync(file)).digest("hex")===bioBlob)return {complete:true}
 const part=Buffer.from(data,"base64")
 if(part.toString("base64")!==data||part.length!==Math.min(block,size-offset))throw Error("分块长度无效")
 const tmp=file+".part"
 mkdirSync(dir,{recursive:true})
 if(!offset)writeFileSync(tmp,part)
 else if(statSync(tmp).size===offset)appendFileSync(tmp,part)
 else throw Error("分块顺序错误")
 if(offset+part.length<size)return {complete:false}
 if(createHash("sha256").update(readFileSync(tmp)).digest("hex")!==bioBlob)throw Error("缓存摘要不匹配")
 renameSync(tmp,file)
 return {complete:true}
}
