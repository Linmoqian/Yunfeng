// 所有者在发起站将团队 Agent 和固定远端清单关联到指定任务。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { record, StationError } from './installation.js';
import { program } from './program.js';
import { control, type Runtime } from './runtime.js';
import { checkRevocation } from './revocations.js';

export async function assignment(home:string,runtime:Runtime,command:string,options:Map<string,string>) {
	const instance=await program(home,runtime);
	if (!instance?.ownerVerified || !instance.available) throw new StationError('DELEGATION_DENIED');
	if (command==='agent') {
		const name=options.get('--name')?.trim();
		if (!name || name.length>32) throw new StationError('INVALID_ARGUMENT');
		const memberId=randomUUID();
		await control(home,runtime,{action:'member',member:{id:memberId,profile:{kind:'agent',name,summary:'云枫研发助手',
			robotControl:false,access:'observer',enabled:true,robot:null,assistant:null}}});
		return {nodeId:runtime.nodeId,memberId};
	}
	const agentId=options.get('--agent'), taskId=options.get('--task'), nodeId=options.get('--peer');
	const id=options.get('--id'), memberId=options.get('--program'), delegationId=options.get('--delegation');
	const digest=options.get('--digest');
	if (!taskId || !id || !digest || !delegationId || !agentId || !nodeId || !memberId
		|| ![taskId,id].every(s=>/^[a-zA-Z0-9_-]{1,96}$/.test(s)) || !/^[a-f0-9]{64}$/.test(digest)
		|| ![agentId,nodeId,memberId,delegationId].every(s=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s))) {
		throw new StationError('INVALID_ARGUMENT');
	}
	checkRevocation(home,delegationId);
	const {snapshot,network}=await control(home,runtime,{action:'snapshot'});
	if (!record(snapshot) || !Array.isArray(snapshot.participants) || !record(network) || !Array.isArray(network.trusted)) {
		throw new StationError('INVALID_TEAM');
	}
	const active=(node:string,member:string,kind:string)=>snapshot.participants instanceof Array &&
		snapshot.participants.some(row=>record(row) && row.nodeId===node && row.id===member && record(row.profile)
			&& row.profile.kind===kind && row.profile.enabled===true);
	const peer=network.trusted.find(row=>record(row) && row.id===nodeId);
	if (!record(peer) || !peer.generation || !active(runtime.nodeId,agentId,'agent') || !active(nodeId,memberId,'program')) {
		throw new StationError('DELEGATION_DENIED');
	}
	const entry={version:1,taskId,agentId,nodeId,memberId,delegationId,id,digest,callerNodeId:runtime.nodeId,generation:peer.generation};
	const directory=join(home,'assignments');
	await mkdir(directory,{recursive:true,mode:0o700});
	const temp=join(directory,randomUUID());
	await writeFile(temp,JSON.stringify(entry),{flag:'wx',mode:0o600});
	await rename(temp,join(directory,'task-'+taskId+'.json'));
	return {taskId,agentId,nodeId,memberId,id};
}
