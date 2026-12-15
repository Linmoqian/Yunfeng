// 按独立编号串联一次构建、定向传输、写入和启动核对。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { setTimeout as delay } from 'node:timers/promises';
import { build } from './build.js';
import { record, StationError } from './installation.js';
import { remote } from './remote.js';
import { checkRevocation } from './revocations.js';
import type { Runtime } from './runtime.js';
import { transfer } from './transfer.js';

export async function iterate(home:string,runtime:Runtime,options:Map<string,string>) {
	const buildId=options.get('--build'), id=options.get('--id');
	const receive=options.get('--receive'), write=options.get('--delegation');
	if (!id || !buildId || id===buildId || !/^[a-zA-Z0-9_-]{1,96}$/.test(id)
		|| !receive || !write || receive===write || ![receive,write].every(v=>/^[a-f0-9-]{36}$/.test(v))
		|| !options.get('--peer') || !options.get('--program') || !options.get('--resource')) {
		throw new StationError('INVALID_ARGUMENT');
	}
	checkRevocation(home,receive);
	checkRevocation(home,write);
	const upload=new Map(options).set('--id',buildId).set('--delegation',receive);
	await build(home,upload);
	const sent=await transfer(home,runtime,'publish',upload);
	if (sent?.state!=='succeeded' || sent.id!==buildId) throw new StationError('TRANSFER_FAILED');
	let result:Record<string,unknown>=await remote(home,runtime,'flash',options);
	const until=Date.now()+300000;
	while (result.state==='dispatching' && Date.now()<until) {
		await delay(500);
		result=await remote(home,runtime,'remote-operation',options);
	}
	if (result.action!=='firmware.flash' || result.buildId!==buildId || result.digest!==sent.digest) {
		throw new StationError('REMOTE_RESULT_UNKNOWN');
	}
	const accepted=result.state==='succeeded' && result.verified===true && record(result.boot) && result.boot.state==='passed';
	if (!accepted) process.exitCode=1;
	return {...result,accepted};
}
