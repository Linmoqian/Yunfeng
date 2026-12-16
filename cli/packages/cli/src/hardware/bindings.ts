// 保存设备端资源核验条件，只向调用方返回别名和未核验状态。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { record, StationError } from './installation.js';
import { stationRequest, type Runtime } from './runtime.js';

const kinds = new Set(['board', 'uart', 'probe', 'pcan']);
const alias = /^[a-z][a-z0-9_-]{0,63}$/;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

async function descriptor() {
	let line = '';
	process.stdin.setEncoding('utf8');
	for await (const chunk of process.stdin) {
		line += chunk;
		if (line.length > 4096) throw new StationError('INVALID_BINDING');
		if (line.includes('\n')) break;
	}
	let data: unknown;
	try { data = JSON.parse(line); } catch { throw new StationError('INVALID_BINDING'); }
	if (!record(data) || typeof data.identity !== 'string' || typeof data.location !== 'string'
		|| Object.keys(data).length !== 2) throw new StationError('INVALID_BINDING');
	const identity = data.identity.trim();
	const location = data.location.trim();
	if ([identity, location].some(value => !value || value.length > 256 || /^(?:.*[\\/])?COM\d+:?$/i.test(value))) {
		throw new StationError('INVALID_BINDING');
	}
	return digest(JSON.stringify([identity, location]));
}

export async function bindings(home: string, memberId: string) {
	const directory = join(home, 'bindings', digest(memberId));
	const files = await readdir(directory).catch((err: unknown) => {
		if (record(err) && err.code === 'ENOENT') return [];
		throw err;
	});
	const resources = [];
	for (const file of files.sort()) {
		if (!file.startsWith('resource-') || !file.endsWith('.json')) continue;
		const row: unknown = JSON.parse(await readFile(join(directory, file), 'utf8'));
		if (!record(row) || typeof row.id !== 'string' || !alias.test(row.id) || file !== 'resource-' + row.id + '.json'
			|| typeof row.kind !== 'string' || !kinds.has(row.kind) || typeof row.fingerprint !== 'string'
			|| !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new StationError('INVALID_BINDING');
		resources.push({ id: row.id, kind: row.kind, verified: false });
	}
	return resources;
}

export async function ports(home: string, runtime: Runtime, memberId: string) {
	const result = await stationRequest(home, runtime, 'ports');
	if (result.memberId !== memberId || !Array.isArray(result.ports)) throw new StationError('PROGRAM_CHANGED');
	return result.ports.map((row: unknown) => {
		if (!record(row) || typeof row.port !== 'string' || !/^COM[0-9]+$/.test(row.port)
			|| (row.fingerprint !== null && (typeof row.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(row.fingerprint)))) {
			throw new StationError('INVALID_RESPONSE');
		}
		return { port: row.port, fingerprint: row.fingerprint };
	});
}

export async function adapters(home:string,runtime:Runtime,memberId:string) {
	const result=await stationRequest(home,runtime,'adapters');
	if(result.memberId!==memberId || !Array.isArray(result.adapters)) throw new StationError('PCAN_UNAVAILABLE');
	return result.adapters.map((row:unknown)=>{
		if (!record(row) || typeof row.deviceId!=='number' || !Number.isInteger(row.deviceId)
			|| typeof row.available!=='boolean' || (row.fingerprint!==null && row.fingerprint!==digest('PCAN-USB:'+row.deviceId))) {
			throw new StationError('INVALID_RESPONSE');
		}
		return {deviceId:row.deviceId,available:row.available,bindable:!!row.fingerprint};
	});
}

export async function bind(home: string, memberId: string, options: Map<string, string>, runtime: Runtime) {
	const id = options.get('--resource');
	const kind = options.get('--kind');
	if (!id || !alias.test(id) || !kind || !kinds.has(kind)) throw new StationError('INVALID_BINDING');
	const port = options.get('--port');
	if (port && (kind !== 'uart' || !/^COM[0-9]+$/i.test(port))) throw new StationError('INVALID_ARGUMENT');
	const deviceId=options.get('--device-id');
	if(deviceId && (kind!=='pcan' || !/^[1-9][0-9]{0,9}$/.test(deviceId)
		|| !(await adapters(home,runtime,memberId)).some(row=>String(row.deviceId)===deviceId && row.bindable))) {
		throw new StationError('DEVICE_UNVERIFIED');
	}
	const fingerprint = deviceId ? digest('PCAN-USB:'+deviceId) : port ? (await ports(home, runtime, memberId)).find(row => row.port === port.toUpperCase())?.fingerprint
		: await descriptor();
	if (!fingerprint) throw new StationError('PORT_UNVERIFIED');
	const file=options.get('--dbc');
	let dbc;
	if(file){
		if (!deviceId || !isAbsolute(file) || !file.toLowerCase().endsWith('.dbc') || basename(file).length>96) {
			throw new StationError('INVALID_DBC');
		}
		const bytes=await readFile(file);
		if(bytes.length>32768 || !bytes.length) throw new StationError('INVALID_DBC');
		dbc={source:basename(file),text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)};
		if(Buffer.byteLength(JSON.stringify(dbc))>60000) throw new StationError('INVALID_DBC');
	}
	const directory = join(home, 'bindings', digest(memberId));
	await mkdir(directory, { recursive: true, mode: 0o700 });
	if ((await bindings(home, memberId)).length >= 128) throw new StationError('BINDING_LIMIT');
	try {
		await writeFile(join(directory, 'resource-' + id + '.json'), JSON.stringify({ id, kind, fingerprint, dbc }),
			{ mode: 0o600, flag: 'wx' });
	} catch (error) {
		if (record(error) && error.code === 'EEXIST') throw new StationError('BINDING_EXISTS');
		throw error;
	}
	return { id, kind, verified: false };
}
