// 受信设备站的定向委派，只把已验证的信封传给本机 Server。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { setTimeout as delay } from 'node:timers/promises';
import { saveWrite } from './receipts.js';
import { record, StationError } from './installation.js';
import { control, stationRequest, type Runtime } from './runtime.js';
import { checkRevocation, retryRevocations, revoke } from './revocations.js';

export function relay(home: string, runtime: Runtime) {
	let stopped = false;
	let timer: NodeJS.Timeout | undefined;
	async function tick() {
		let interval = 250;
		try {
			const envelope = await control(home,runtime,{action:'programTransport',method:'take'});
			if (!stopped && envelope.pending === true && typeof envelope.key === 'string') {
				const response = await stationRequest(home,runtime,'peer',envelope);
				await control(home,runtime,{action:'programTransport',method:'reply',key:envelope.key,result:response.result});
				interval = 5;
			}
		} catch { interval=3000; }
		if (!stopped) timer=setTimeout(tick,interval);
	}
	void tick();
	const stopRetry=retryRevocations(home,runtime,deliver);
	return () => { stopped=true; clearTimeout(timer); stopRetry(); };
}

export async function remote(home: string, runtime: Runtime, command: string, options: Map<string,string>) {
	if (command === 'remote-revoke') return revoke(home,runtime,options,deliver);
	const taskId = options.get('--task'), id = options.get('--id'), delegationId = options.get('--delegation');
	if (command === 'flash') return deliver(home,runtime,options,{method:'flash',id,taskId,delegationId,
		project:options.get('--project'),resource:options.get('--resource'),buildId:options.get('--build')});
	if (command === 'remote-sequence') return deliver(home,runtime,options,{method:'sequence',id,taskId,delegationId,digest:options.get('--digest')});
	const request = command === 'remote' ? {
		method:'invoke',id,taskId,delegationId,project:options.get('--project'),resource:options.get('--resource'),
		action:options.get('--action'),ttlMs:Number(options.get('--ttl-ms')),
		...(options.has('--baud') ? { baud:Number(options.get('--baud')) } : {}),
	} : { method:command === 'remote-cancel' ? 'cancel' : 'operation', id,taskId,delegationId };
	return deliver(home,runtime,options,request);
}

export async function deliver(home:string, runtime:Runtime, options:Map<string,string>, request:Record<string,unknown>) {
	const peer = options.get('--peer'), program = options.get('--program');
	const {taskId,id,delegationId} = request;
	if (!peer || !program || !taskId || !id || !delegationId) throw new StationError('INVALID_ARGUMENT');
	if (request.method === 'send' || request.method === 'flash' || request.method === 'invoke' || request.method === 'put' || request.method === 'sequence') {
		checkRevocation(home,String(delegationId));
	}
	const call = (msg: object) => control(home,runtime,{action:'programTransport',peer,program,...msg})
		.catch(()=>{throw new StationError('REMOTE_UNAVAILABLE');});
	const { key } = await call({method:'send',request});
	if (typeof key !== 'string') throw new StationError('REMOTE_UNAVAILABLE');
	const until = Date.now()+9000;
	while (Date.now()<until) {
		await delay(120);
		const reply = await call({method:'poll',key});
		if (reply.key !== key) break;
		if (reply.pending === true) continue;
		if (!record(reply.result) || !record(reply.result.body)) break;
		const {status,body} = reply.result;
		if (status === 403) throw new StationError('DELEGATION_DENIED');
		if (status === 409) throw new StationError('OPERATION_CONFLICT');
		if (status !== 200 || body.id !== id || body.nodeId !== peer || body.memberId !== program) break;
		if (request.method !== 'cancel' && (body.callerNodeId !== runtime.nodeId || body.taskId !== taskId
			|| body.delegationId !== delegationId)) break;
		if(request.method==='flash' || request.method==='operation') await saveWrite(home,body);
		return body;
	}
	throw new StationError('REMOTE_RESULT_UNKNOWN');
}
