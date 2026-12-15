/** route · 科研工作台 · 仅允许当前科研任务读写独立工作台，选区问答不进入任务指令队列
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import {json} from "../../routes.js"
import {getTaskContext} from "../../task/task-context.js"
import {piReasoner} from "../reasoner.js"
import {BioWorkspace} from "./workspace.js"

export async function handleBio(id:string,body:Record<string,unknown>){
 const {store,hub}=getTaskContext(),task=store.get(id)
 if(task?.mode!=="research"||!task.autonomy)return json({error:"科研任务不存在"},404)
 const ws=new BioWorkspace(store.bioDirectory(id),summary=>hub.emit(id,"bio_updated",summary))
 const provider=task.model?.provider??""
 try{
   if(body.action==="inspect_selection"||body.action==="ask"){
     const {preview,allowed,target}=ws.inspect(body,provider)
     if(body.action==="inspect_selection")return json({preview,allowed,target,provider})
     if(!allowed)return json({error:"需要当前任务的数据外发授权"},403)
     if(typeof body.question!=="string"||!body.question.trim()||body.question.length>2000)throw Error("问题应为 1 至 2000 个字符")
     const reply=await piReasoner(task.cwd,task.model)("bio",{question:body.question,selection:preview},AbortSignal.timeout(60000))
       .catch(()=>{throw Error("选区模型不可用，请检查模型配置、登录及网络")})
     return json({reply,target,revision:body.revision})
   }
   return json(await ws.call(body,provider))
 }catch(error){
   return json({error:error instanceof Error && !("code" in error)?error.message:"工作空间暂不可用"},400)
 }
}
