// 从本机运行记录核对进程，再用节点控制凭据查询设备站。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { record, StationError } from './installation.js';

export type Runtime = { node: string; server: string; nodeId: string; nodePid: number; serverPid: number };
export const local = (url: unknown): url is string =>
	typeof url === 'string' && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(url);

export async function running(home: string): Promise<Runtime | undefined> {
	try {
		const value: unknown = JSON.parse(await readFile(join(home, 'runtime.json'), 'utf8'));
		if (!record(value) || !local(value.node) || !local(value.server) || typeof value.nodeId !== 'string'
			|| typeof value.nodePid !== 'number' || typeof value.serverPid !== 'number'
			|| !Number.isSafeInteger(value.nodePid) || value.nodePid <= 0
			|| !Number.isSafeInteger(value.serverPid) || value.serverPid <= 0) throw new StationError('INVALID_RUNTIME');
		process.kill(value.nodePid, 0);
		return { node: value.node, server: value.server, nodeId: value.nodeId, nodePid: value.nodePid, serverPid: value.serverPid };
	} catch (error) {
		if (record(error) && (error.code === 'ENOENT' || error.code === 'ESRCH')) return undefined;
		throw error;
	}
}

export async function request(url: string, init?: RequestInit) {
	const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8000) }).catch((err: unknown) => {
		const reason = err instanceof Error ? err.cause : null;
		const code = record(reason) && typeof reason.code === 'string' && /^[A-Z_]{1,32}$/.test(reason.code) ? reason.code : 'UNREACHABLE';
		throw new StationError((url.endsWith('/v1/local') ? 'NODE_' : 'SERVER_') + code);
	});
	const result: unknown = await response.json();
	if (!response.ok && record(result) && result.error === 'DELEGATION_DENIED') throw new StationError('DELEGATION_DENIED');
	if (!response.ok && record(result) && result.error === 'OPERATION_CONFLICT') throw new StationError('OPERATION_CONFLICT');
	if (!response.ok || !record(result)) throw new StationError('STATION_UNAVAILABLE');
	return result;
}

export async function control(home: string, runtime: Runtime, input: object) {
	const token = await readFile(join(home, 'team', 'control.token'), 'utf8');
	return request(runtime.node + '/v1/local', { method: 'POST', body: JSON.stringify(input),
		headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } });
}

export async function inspect(home: string, runtime: Runtime) {
	const snapshot = await control(home, runtime, { action: 'snapshot' });
	if (!record(snapshot.node) || snapshot.node.id !== runtime.nodeId) throw new StationError('NODE_CHANGED');
	const server = await request(runtime.server + '/api/health');
	const hardware = await request(runtime.server + '/api/hardware/status');
	if (server.service !== 'yunfeng-server' || hardware.protocol !== 1) throw new StationError('INCOMPATIBLE');
	return { running: true, node: { id: runtime.nodeId }, server: { version: server.version },
		hardware: { version: hardware.version, protocol: hardware.protocol, capabilities: hardware.capabilities } };
}

export async function manage(home: string, action: string) {
	const runtime = await running(home);
	if (!runtime) return { running: false };
	if (action === 'status') return inspect(home, runtime);
	const result = await control(home, runtime, { action: 'shutdown' });
	return { stopping: result.stopping === true };
}

export async function stationRequest(home: string, runtime: Runtime, path: string, body?: object) {
	process.kill(runtime.serverPid, 0);
	const secret = await readFile(join(home, 'station.token'), 'utf8');
	const result = await request(runtime.server + '/api/hardware/' + path, {
		method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
		headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
	});
	if (result.nodeId !== runtime.nodeId) throw new StationError('NODE_CHANGED');
	return result;
}
