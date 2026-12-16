// 设备端命令仅输出结构化结果，错误不回显路径或凭据。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { isAbsolute } from 'node:path';
import { doctor, install, StationError, uninstall } from './installation.js';
import { stationRequest, manage, running } from './runtime.js';
import { start } from './start.js';
import { program, register, setEnabled } from './program.js';
import { network } from './network.js';
import { adapters, bind, ports } from './bindings.js';
import { deliver,remote } from './remote.js';
import { transfer } from './transfer.js';
import { assignment } from './assignment.js';
import { iterate } from './iterate.js';
import { build } from './build.js';

const target = ['--peer','--program','--id','--task','--delegation'];
const optionsByAction: Record<string, string[]> = {
	remote: [...target,'--project','--resource','--action','--baud','--ttl-ms'],
	'remote-operation': target, 'remote-cancel': target,
	'remote-sequence': [...target,'--digest'],
	'remote-revoke': ['--peer','--program','--task','--delegation'],
	install: ['--server', '--node-bin', '--hardware-bin'],
	register: ['--owner-name', '--name'],
	agent: ['--name'], assign: [...target,'--agent','--digest'],
	recipe: ['--project'],build:['--project','--task','--id'],
	delegate: ['--caller-node','--caller-member','--project','--task','--resource','--action','--baud','--ttl-ms','--max-ms','--count','--digest','--bytes','--recipe','--board'],
	iterate:[...target,'--project','--resource','--build','--receive'],
	profile:['--resource'], flash:[...target,'--project','--resource','--build'],
	publish: [...target,'--project','--resource','--part'],
	transfer: [...target,'--project','--resource','--file','--part'],
	'transfer-status': [...target,'--project','--resource'],
	revoke: ['--id'],
	send:[...target,'--action','--project','--resource'],
	'check-send': ['--delegation','--project','--task','--resource','--action'],
	invoke: ['--id','--delegation','--project','--task','--resource','--action','--baud','--ttl-ms'],
	capture: ['--id', '--task', '--resource', '--ttl-ms', '--baud'], read: ['--id', '--task', '--after'],
	bind: ['--resource', '--kind', '--port','--device-id','--dbc'],
	'can-capture':['--id','--task','--resource','--ttl-ms','--bitrate'],
	submit: ['--id','--task','--resource','--ttl-ms'], operation: ['--id'], cancel: ['--id'],
	pair: ['--address'], confirm: ['--session'], unpair: ['--peer'],
};

async function readTemplate() {
	let line = '';
	process.stdin.setEncoding('utf8');
	for await (const chunk of process.stdin) {
		line += chunk;
		if (line.length > 2048) throw new StationError('DELEGATION_DENIED');
		if (line.includes('\n')) break;
	}
	return JSON.parse(line) as unknown;
}

function help() {
	return {
		usage: 'yunfeng hardware <install|doctor|start|status|stop|uninstall> --home <absolute-directory>',
		install: '--server <index.js> --node-bin <yunfeng-team-node> --hardware-bin <yunfeng-hardware>',
		network: 'network | pair --address <https-endpoint> | pairings | confirm --session <id> (stdin) | unpair --peer <id> | callers',
		program: 'register --owner-name <owner> --name <program> | enable | disable | delegations',
		firmware:'recipe --project <project> (stdin JSON) | build --project <project> --task <task> --id <build>',
		iterate:'iterate --build <new build id> --receive <receive grant> (flash options with separate write id)',
		flash:'profile --resource <board alias> (stdin JSON) | delegate --action firmware.flash --board <board> --recipe <digest> | flash --project <project> --resource <board alias> --build <received build id> (remote target with separate write id)',
		publish:'delegate --action firmware.receive --board <board> --recipe <digest> | publish --project <project> --resource <board alias> (remote target with build id)',
		agent: 'agent --name <name> | assign --agent <member> --digest <approved sha256> (remote target)',
		withdraw: 'remote-revoke --peer <node> --program <member> --task <task> --delegation <grant>',
		sequence: 'delegate --action sequence (stdin JSON) | remote-sequence --digest <approved sha256> (remote target)',
		file: 'delegate --action artifact.receive --digest <sha256> --bytes <size> | transfer --file <absolute-file> [--part <index>] | transfer-status (remote target plus --resource and --project)',
		remote: 'remote (invoke options) | remote-operation | remote-cancel --peer <node> --program <member> --id <id> --task <task> --delegation <grant>',
		template: 'delegate --action <uart.send|can.send> (stdin JSON) | check-send --delegation <id> --action <uart.send|can.send> --resource <name> --task <task> --project <project> (stdin JSON, never writes)',
		invoke: 'invoke --id <id> --delegation <grant> --project <project> --task <task> --resource <name> --action <resource.reserve|uart.capture> [--baud <rate>] --ttl-ms <ms>',
		authority: 'delegate --caller-node <node> --caller-member <member> --project <project> --task <task> --resource <name> --action <resource.reserve|uart.capture> [--baud <rate>] --ttl-ms <ms> --max-ms <ms> --count <n> | revoke --id <grant>',
		uart: 'capture --id <id> --task <task> --resource <alias> --ttl-ms <milliseconds> --baud <rate> | read --id <id> --task <task> --after <cursor>',
		send:'send --delegation <id> --task <task> --id <operation> --action <uart.send|can.send> --project <project> --resource <alias> [--peer <node> --program <program>] (stdin JSON)',
		can:'adapters | bind --kind pcan --device-id <id> --resource <alias> [--dbc <absolute path>] | can-capture --bitrate <rate> (capture options) | delegate and remote --action can.capture --bitrate <rate>',
		bind: 'ports | bind --resource <alias> --kind <board|uart|probe|pcan> (stdin JSON or --port COMn for uart)',
		operations: 'submit --id <id> --task <task> --resource <alias> --ttl-ms <milliseconds> | operation --id <id> | cancel --id <id>',
	};
}

function parseOptions(action:string,args:string[]) {
	const options = new Map<string,string>();
	for (let i = 0; i < args.length; i += 2) {
		const key = args[i]==='--bitrate' && ['remote','delegate','invoke'].includes(action)?'--baud':args[i], value = args[i + 1];
		if (!key || !value || options.has(key) || (key !== '--home' && !optionsByAction[action]?.includes(key))) {
			throw new StationError('INVALID_ARGUMENT');
		}
		options.set(key, value);
	}
	return options;
}

async function execute([action, ...args]: string[]) {
	if (!action || action === 'help') return help();
	const options=parseOptions(action,args);
	const home = options.get('--home');
	if (!home || !isAbsolute(home)) throw new StationError('ABSOLUTE_HOME_REQUIRED');
	if (action === 'install') return install(home, options);
	if (action === 'recipe' || action === 'build') return build(home,options,action==='recipe'?await readTemplate():undefined);
	if (action === 'uninstall') {
		if (await running(home)) throw new StationError('STOP_REQUIRED');
		return uninstall(home);
	}
	if (action === 'doctor') return doctor(home);
	if (action === 'start') return start(home);
	if (action === 'stop') return manage(home, action);
	const runtime = await running(home);
	if (action === 'status') return runtime ? { ...await manage(home, action), program: await program(home, runtime) } : { running: false };
	if (!runtime) throw new StationError('NOT_RUNNING');
	if (action === 'iterate') return iterate(home,runtime,options);
	if (action === 'profile') {
		const {resource,board}=await stationRequest(home,runtime,'delegations/profile',{
			resource:options.get('--resource'),profile:await readTemplate(),
		});
		return {resource,board};
	}
	if (action === 'agent' || action === 'assign') return assignment(home,runtime,action,options);
	if (['transfer','transfer-status','publish'].includes(action)) return transfer(home,runtime,action,options);
	if (['flash','remote','remote-operation','remote-cancel','remote-revoke','remote-sequence'].includes(action)) return remote(home,runtime,action,options);
	if (action === 'delegations') return stationRequest(home, runtime, 'delegations');
	if(action==='send'){
		const fields={delegationId:options.get('--delegation'),taskId:options.get('--task'),id:options.get('--id'),
			resource:options.get('--resource'),project:options.get('--project'),action:options.get('--action'),template:await readTemplate()};
		return options.has('--peer') || options.has('--program') ? deliver(home,runtime,options,{method:'send',...fields})
			: stationRequest(home,runtime,'send',fields);
	}
	if (action === 'check-send') return stationRequest(home,runtime,'check-send',{
		delegationId: options.get('--delegation'), taskId: options.get('--task'), project: options.get('--project'),
		action: options.get('--action'), resource: options.get('--resource'), template: await readTemplate(),
	});
	if (action === 'invoke') {
		return stationRequest(home, runtime, 'invoke', {
			id: options.get('--id'), delegationId: options.get('--delegation'), project: options.get('--project'),
			taskId: options.get('--task'), resource: options.get('--resource'), action: options.get('--action'),
			ttlMs: Number(options.get('--ttl-ms')), ...(options.has('--baud') ? { baud: Number(options.get('--baud')) } : {}),
		});
	}
	if (action === 'revoke') {
		const id = options.get('--id');
		if (!id || !/^[a-f0-9-]{36}$/.test(id)) throw new StationError('INVALID_ARGUMENT');
		return stationRequest(home, runtime, 'delegations/' + id + '/revoke', {});
	}
	if (action === 'delegate') {
		const instance = await program(home, runtime);
		if (!instance?.ownerVerified || !instance.available) throw new StationError('DELEGATION_DENIED');
		return stationRequest(home, runtime, 'delegations', {
			callerNodeId: options.get('--caller-node'), callerMemberId: options.get('--caller-member'),
			project: options.get('--project'), taskId: options.get('--task'), resource: options.get('--resource'),
			action: options.get('--action'), ttlMs: Number(options.get('--ttl-ms')), maxMs: Number(options.get('--max-ms')),
			count: Number(options.get('--count')), ...(options.has('--baud') ? { baud: Number(options.get('--baud')) } : {}),
			...(options.get('--action') === 'artifact.receive' ? {digest:options.get('--digest'),bytes:Number(options.get('--bytes'))} : {}),
			...(['firmware.receive','firmware.flash'].includes(options.get('--action') ?? '') ? {board:options.get('--board'),recipeDigest:options.get('--recipe')} : {}),
			...(options.get('--action') === 'sequence' ? {sequence:await readTemplate()} : {}),
			...(['uart.send','can.send'].includes(options.get('--action') ?? '') ? { template:await readTemplate() } : {}),
		});
	}
	if (['submit', 'operation', 'cancel', 'can-capture','capture', 'read'].includes(action)) {
		const id = options.get('--id');
		if (!id || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,95}$/.test(id)) throw new StationError('INVALID_ARGUMENT');
		if (action === 'operation') return stationRequest(home, runtime, 'operations/' + id);
		if (action === 'cancel') return stationRequest(home, runtime, 'operations/' + id + '/cancel', {});
		if (!(await program(home, runtime))?.available) throw new StationError('PROGRAM_UNAVAILABLE');
		if (action === 'read') {
			const task = options.get('--task'), after = options.get('--after') ?? '0';
			if (!task || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,95}$/.test(task) || !/^\d{1,15}$/.test(after)) {
				throw new StationError('INVALID_ARGUMENT');
			}
			return stationRequest(home, runtime, 'operations/' + id + '/uart/' + task + '/' + after);
		}
		const operation = action==='can-capture'?{action:'can.capture',baud:Number(options.get('--bitrate'))}
			: action === 'capture' ? { action: 'uart.capture', baud: Number(options.get('--baud')) }
			: { action: 'resource.reserve' };
		return stationRequest(home, runtime, 'operations', { id, ...operation, taskId: options.get('--task'),
			resource: options.get('--resource'), ttlMs: Number(options.get('--ttl-ms')) });
	}
	if (['network','pair','pairings','confirm','unpair','callers'].includes(action)) return network(home, runtime, action, options);
	if (action === 'register') return register(home, runtime, options);
	if (action === 'adapters' || action === 'bind' || action === 'ports') {
		const instance = await program(home, runtime);
		if (!instance?.available) throw new StationError('PROGRAM_UNAVAILABLE');
		if (action === 'adapters') return {adapters:await adapters(home,runtime,instance.memberId)};
		if (action === 'ports') {
			const rows = await ports(home, runtime, instance.memberId);
			return { ports: rows.map(row => ({ port: row.port, bindable: !!row.fingerprint })) };
		}
		return bind(home, instance.memberId, options, runtime);
	}
	if (action === 'enable' || action === 'disable') return setEnabled(home, runtime, action === 'enable');
	throw new StationError('UNKNOWN_ACTION');
}

/** 直接运行时由 CLI 分派，参数校验失败以非零退出码结束。 */
export async function hardware(args: string[]) {
	try {
		console.log(JSON.stringify(await execute(args)));
	} catch (error) {
		const code = error instanceof StationError ? error.message : error instanceof SyntaxError ? 'INVALID_JSON' : 'STATION_FAILED';
		console.error(JSON.stringify({ error: code }));
		process.exitCode = 1;
	}
}
