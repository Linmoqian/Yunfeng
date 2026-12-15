// 生物工作台 · 任务内复用已校验的大字段，切换任务释放缓存
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
type Call=(action:string,body:Record<string,unknown>)=>Promise<{data?:string;complete:boolean;size?:number}>
export async function digest(value:string){
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))
 return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("")
}
export class Transfer{
 private cache=new Map<string,string>()
 private keep(key:string,value:string){
   this.cache.set(key,value)
   if(this.cache.size>12)this.cache.delete(this.cache.keys().next().value!)
 }
 async pack(items:unknown,call:Call){
   const ids=new Map<string,string>()
   for(const [id,value] of this.cache)ids.set(value,id)
   const pending=new Set<string>()
   JSON.stringify(items,(_,v)=>{
     if(typeof v==="string"&&v.length>=8192){if(!ids.has(v))pending.add(v);return ""}
     return v
   })
   for(const value of pending){
     const bioBlob=await digest(value),bytes=new TextEncoder().encode(value)
     for(let offset=0;offset<bytes.length;offset+=65536){
       let raw=""
       for(const n of bytes.subarray(offset,offset+65536))raw+=String.fromCharCode(n)
       const response=await call("put_chunk",{bioBlob,offset,size:bytes.length,data:btoa(raw)})
       if(response.complete)break
     }
     ids.set(value,bioBlob)
     this.keep(bioBlob,value)
   }
   return JSON.parse(JSON.stringify(items,(_,v)=>ids.has(v)?{bioBlob:ids.get(v)}:v))
 }
 async unpack(manifest:unknown,call:Call){
   const refs=new Set<string>()
   const text=JSON.stringify(manifest,(_,v)=>{if(v?.bioBlob)refs.add(v.bioBlob);return v})
   const values=new Map(this.cache)
   for(const bioBlob of refs){
     if(values.has(bioBlob))continue
     const decoder=new TextDecoder("utf-8",{fatal:true})
     let value=""
     for(let offset=0;;offset+=65536){
       const {data,complete}=await call("read_chunk",{bioBlob,offset})
       if(!data)throw Error("缺少缓存分块")
       const part=Uint8Array.from(atob(data),s=>s.charCodeAt(0))
       value+=decoder.decode(part,{stream:!complete})
       if(complete)break
     }
     if(await digest(value)!==bioBlob)throw Error("缓存校验失败")
     values.set(bioBlob,value)
     this.keep(bioBlob,value)
   }
   return JSON.parse(text,(_,v)=>v?.bioBlob?values.get(v.bioBlob):v)
 }
}
