// 只保留定向核验后的写入摘要，供同机任务关闭再打开时读取。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { record,StationError } from './installation.js';

export async function saveWrite(home:string,body:Record<string,unknown>) {
	const {id,taskId,nodeId,memberId,resource,buildId,digest,board,stage,state,verified,reason,createdAt,action}=body;
	if(action!=='firmware.flash') return;
	const key=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
	const dir=join(home,'receipts',key([taskId,nodeId,memberId]));
	const dest=join(dir,key(id)+'.json');
	const temp=join(dir,randomUUID()+'.tmp');
	const b=record(body.boot)?body.boot:undefined;
	const boot=b && {state:b.state,resource:b.resource,clockId:b.clockId,timeUs:b.timeUs,seq:b.seq,at:b.at,digest:b.digest,reason:b.reason};
	const g=record(body.gap)?body.gap:undefined;
	const gap=g && {at:g.at,resumedAt:g.resumedAt,from:g.from,resumeId:g.resumeId};
	const data=JSON.stringify({id,taskId,nodeId,memberId,resource,buildId,digest,board,stage,state,verified,reason,
		createdAt,action,boot,gap});
	if(Buffer.byteLength(data)>4096) throw new StationError('INVALID_RESPONSE');
	try {
		await mkdir(dir,{recursive:true,mode:0o700});
		await writeFile(temp,data,{flag:'wx',mode:0o600});
		await rename(temp,dest);
	} catch {throw new StationError('RECEIPT_NOT_SAVED');}
}
