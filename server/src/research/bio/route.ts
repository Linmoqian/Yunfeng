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
   if(body.action==="put_chunk"||body.action==="read_chunk")return json(ws.chunk(body))
   if(body.action==="get_workspace"&&body.compact)return json(ws.manifest())
   if(body.action==="save"&&body.compact){
     const {revision}=await ws.call(body)
     return json({revision})
   }
   if(body.action==="history")return json({history:ws.history()})
   if(body.action==="receipt"){await ws.call(body);return json({ok:true})}
   if(body.action==="inspect_selection"||body.action==="ask"){
     const {preview,allowed,target}=ws.inspect(body,provider)
     if(body.action==="inspect_selection")return json({preview,allowed,target,provider})
     if(!allowed)return json({error:"需要当前任务的数据外发授权"},403)
     return json(await ws.ask(body,provider,context=>piReasoner(task.cwd,task.model)("bio",context,AbortSignal.timeout(60000))
       .catch(()=>{throw Error("选区模型不可用，请检查模型配置、登录及网络")})))
   }
   return json(await ws.call(body,provider))
 }catch(error){
   return json({error:error instanceof Error && !("code" in error)?error.message:"工作空间暂不可用"},400)
 }
}
