// 先持久化撤权意图，设备站确认前禁止使用原委托继续提交。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { StationError } from './installation.js';
import type { Runtime } from './runtime.js';

type Entry = {peer:string; program:string; task:string; grantId:string; revokedAt:number|null};
type Send = (home:string, runtime:Runtime, options:Map<string,string>, request:Record<string,unknown>)=>Promise<Record<string,unknown>>;

function use<T>(home:string, run:(db:DatabaseSync)=>T):T {
	const db=new DatabaseSync(join(home,'revocations.sqlite'));
	try {
		db.exec(`PRAGMA busy_timeout=1000;
		  CREATE TABLE IF NOT EXISTS requests(
		    peer TEXT NOT NULL, program TEXT NOT NULL, task TEXT NOT NULL, grantId TEXT PRIMARY KEY,
		    revokedAt INTEGER, attempted INTEGER NOT NULL
		  ) STRICT;`);
		return run(db);
	} finally { db.close(); }
}

export function checkRevocation(home:string,id:string) {
	const row=use(home,db=>db.prepare("SELECT revokedAt FROM requests WHERE grantId=?").get(id));
	if (row) throw new StationError(row.revokedAt===null?'REVOCATION_PENDING':'DELEGATION_DENIED');
}

async function attempt(home:string,runtime:Runtime,entry:Entry,send:Send) {
	const {peer,program,task,grantId}=entry;
	const target={nodeId:peer,memberId:program,taskId:task,delegationId:grantId};
	let revokedAt=entry.revokedAt;
	if (!revokedAt) {
		const options=new Map([['--peer',peer],['--program',program]]);
		const reply=await send(home,runtime,options,{method:'revoke',id:grantId,taskId:task,delegationId:grantId})
			.catch(()=>undefined);
		if (reply?.state==='revoked' && typeof reply.revokedAt==='number' && Number.isSafeInteger(reply.revokedAt)) {
			revokedAt=reply.revokedAt;
			use(home,db=>db.prepare("UPDATE requests SET revokedAt=? WHERE grantId=?").run(reply.revokedAt as number,grantId));
		}
	}
	return revokedAt ? {...target,state:'revoked',revokedAt} : {...target,state:'pending'};
}

export function revoke(home:string,runtime:Runtime,options:Map<string,string>,send:Send) {
	const peer=options.get('--peer'), program=options.get('--program'), task=options.get('--task'), grantId=options.get('--delegation');
	if (!peer || !program || !task || !grantId || !/^[A-Za-z0-9_-]{1,96}$/.test(task)
		|| ![peer,program,grantId].every(id=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))) {
		throw new StationError('INVALID_ARGUMENT');
	}
	const entry=use(home,db=>{
		db.prepare('INSERT OR IGNORE INTO requests VALUES (?,?,?,?,NULL,?)').run(peer,program,task,grantId,Date.now());
		return db.prepare('SELECT * FROM requests WHERE grantId=?').get(grantId) as Entry;
	});
	if (entry.peer!==peer || entry.program!==program || entry.task!==task) throw new StationError('OPERATION_CONFLICT');
	return attempt(home,runtime,entry,send);
}

export function retryRevocations(home:string,runtime:Runtime,send:Send) {
	let busy=false;
	const timer=setInterval(async()=>{
		if (busy) return;
		busy=true;
		try {
			const now=Date.now();
			const row=use(home,db=>db.prepare(`UPDATE requests SET attempted=? WHERE grantId=(
			  SELECT grantId FROM requests WHERE revokedAt IS NULL AND attempted<? ORDER BY attempted LIMIT 1
			) RETURNING *`).get(now,now-2500) as Entry|undefined);
			if (row) await attempt(home,runtime,row,send);
		} catch { console.error(JSON.stringify({error:'REVOCATION_UNAVAILABLE'})); }
		finally { busy=false; }
	},1500);
	return ()=>clearInterval(timer);
}
