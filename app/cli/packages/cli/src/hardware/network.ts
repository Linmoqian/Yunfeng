// 复用本机团队节点执行直接配对，确认码只从标准输入读取。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createInterface } from 'node:readline/promises';
import { record, StationError } from './installation.js';
import { control, type Runtime } from './runtime.js';

async function readCode() {
	const lines = createInterface({ input: process.stdin, terminal: false });
	try {
		for await (const line of lines) {
			if (/^\d{3}-\d{3}$/.test(line.trim())) return line.trim();
			break;
		}
	} finally { lines.close(); }
	throw new StationError('INVALID_CODE');
}

function identifier(id: string | undefined) {
	if (!id || !/^[0-9a-f-]{36}$/i.test(id)) throw new StationError('INVALID_IDENTIFIER');
	return id;
}

async function command(action: string, options: Map<string, string>) {
	if (action === 'pair') {
		const address = options.get('--address');
		if (!address || !address.startsWith('https://')) throw new StationError('INVALID_ADDRESS');
		return { action: 'network', operation: 'pair', address };
	}
	if (action === 'confirm') {
		return { action: 'network', operation: 'confirm', id: identifier(options.get('--session')), code: await readCode() };
	}
	if (action === 'unpair') {
		return { action: 'network', operation: 'revoke', id: identifier(options.get('--peer')) };
	}
	return { action: 'snapshot' };
}

export async function network(home: string, runtime: Runtime, action: string, options: Map<string, string>) {
	const snapshot = await control(home, runtime, await command(action, options));
	const data = snapshot.network;
	if (!record(data) || !Array.isArray(data.trusted) || !Array.isArray(data.pairings)) {
		throw new StationError('NETWORK_UNAVAILABLE');
	}
	if (action === 'pair' || action === 'pairings') {
		return { pairings: data.pairings.flatMap((entry: unknown) => {
			if (!record(entry) || !record(entry.peer) || typeof entry.code !== 'string'
				|| !/^\d{3}-\d{3}$/.test(entry.code)) return [];
			return [{ id: entry.id, peerId: entry.peer.id, code: entry.code, expires: entry.expires,
				confirmed: entry.confirmed, remoteConfirmed: entry.remoteConfirmed }];
		}) };
	}
	if (action === 'callers') {
		if (!record(snapshot.snapshot) || !Array.isArray(snapshot.snapshot.participants)) throw new StationError('INVALID_TEAM');
		const nodes = new Set([runtime.nodeId, ...data.trusted.flatMap((entry:unknown) =>
			record(entry) && entry.generation && entry.fingerprint ? [entry.id] : [])]);
		return { teamReady: !!snapshot.snapshot.team, syncIssue: !!data.error,
			callers: snapshot.snapshot.participants.flatMap((p:unknown) => {
				if (!record(p) || !nodes.has(p.nodeId) || !record(p.profile) || !p.profile.enabled
					|| (p.profile.kind !== 'human' && p.profile.kind !== 'agent')) return [];
				return [{ memberId:p.id,nodeId:p.nodeId,kind:p.profile.kind,name:p.profile.name }];
			}) };
	}
	return { address: data.address, endpoints: data.endpoints,
		trusted: data.trusted.flatMap((peer: unknown) => record(peer) ? [{ id: peer.id, name: peer.name }] : []) };
}
