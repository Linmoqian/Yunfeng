// 以宿主和成员编号恢复硬件程序，只从运行中的原生服务发布能力。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { record, StationError } from './installation.js';
import { control, request, type Runtime } from './runtime.js';
import { bindings } from './bindings.js';

type Identity = { nodeId: string; memberId: string; ownerId: string };

async function identity(home: string, runtime: Runtime): Promise<Identity | undefined> {
	try {
		const saved: unknown = JSON.parse(await readFile(join(home, 'program.json'), 'utf8'));
		if (!record(saved) || saved.nodeId !== runtime.nodeId || typeof saved.memberId !== 'string'
			|| typeof saved.ownerId !== 'string') throw new StationError('NODE_CHANGED');
		return { nodeId: runtime.nodeId, ownerId: saved.ownerId, memberId: saved.memberId };
	} catch (err) {
		if (record(err) && err.code === 'ENOENT') return undefined;
		throw err;
	}
}

function member(id: string, name: string, kind: 'human' | 'program') {
	return { id, profile: { kind, name, summary: '云枫硬件站', robotControl: false,
		access: 'observer', enabled: true, robot: null, assistant: null } };
}

function participant(data: Record<string, unknown>, id: string, nodeId: string, kind: string) {
	if (!record(data.snapshot) || !Array.isArray(data.snapshot.participants)) throw new StationError('INVALID_TEAM');
	const item: unknown = data.snapshot.participants.find((entry: unknown) =>
		record(entry) && entry.id === id && entry.nodeId === nodeId);
	if (!record(item) || !record(item.profile) || item.profile.kind !== kind) throw new StationError('MEMBER_CHANGED');
	return item.profile;
}

export async function register(home: string, runtime: Runtime, options: Map<string, string>) {
	const existing = await identity(home, runtime);
	if (existing) return existing;
	const name = options.get('--name')?.trim();
	const ownerName = options.get('--owner-name')?.trim();
	if (!name || !ownerName || name.length > 32 || ownerName.length > 32) throw new StationError('NAME_REQUIRED');
	const admin = (input: object) => control(home, runtime, input);
	let data = await admin({ action: 'snapshot' });
	if (!record(data.snapshot)) throw new StationError('INVALID_TEAM');
	if (!data.snapshot.team) data = await admin({ action: 'create', name: '本机硬件站' });
	const owner = record(data.ownership) ? data.ownership.ownerId : undefined;
	const ownerId = typeof owner === 'string' ? owner : randomUUID();
	if (owner) {
		const profile = participant(data, ownerId, runtime.nodeId, 'human');
		if (profile.name !== ownerName || !profile.enabled) throw new StationError('OWNER_CHANGED');
	} else {
		await admin({ action: 'member', member: member(ownerId, ownerName, 'human') });
		if (record(data.ownership)) {
			await admin({ action: 'ownership', ownerId, relationshipManagementAllowed: false });
		}
	}
	const memberId = randomUUID();
	await admin({ action: 'member', member: member(memberId, name, 'program') });
	await admin({ action: 'relation', relation: { memberId, parentId: ownerId } });
	const ids = { nodeId: runtime.nodeId, memberId, ownerId };
	await writeFile(join(home, 'program.json'), JSON.stringify(ids), { flag: 'wx', mode: 0o600 });
	await program(home, runtime, true);
	return ids;
}

export async function setEnabled(home: string, runtime: Runtime, enabled: boolean) {
	const ids = await identity(home, runtime);
	if (!ids) throw new StationError('NOT_REGISTERED');
	const snapshot = await control(home, runtime, { action: 'snapshot' });
	const profile = participant(snapshot, ids.memberId, ids.nodeId, 'program');
	await control(home, runtime, { action: 'member', member: { id: ids.memberId, profile: { ...profile, enabled } } });
	if (enabled) await program(home, runtime, true);
	return { ...ids, enabled };
}

export async function program(home: string, runtime: Runtime, refresh = false) {
	const ids = await identity(home, runtime);
	if (!ids) return null;
	const snapshot = await control(home, runtime, { action: 'snapshot' });
	const owner = participant(snapshot, ids.ownerId, ids.nodeId, 'human');
	const profile = participant(snapshot, ids.memberId, ids.nodeId, 'program');
	const ownerVerified = record(snapshot.ownership) && snapshot.ownership.ownerId === ids.ownerId;
	const resources = await bindings(home, ids.memberId);
	const unavailable = { ...ids, ownerVerified, resources, available: false, capabilities: [] };
	if (!profile.enabled || !owner.enabled || (record(snapshot.ownership) && !ownerVerified)) return unavailable;
	const credential = await control(home, runtime, { action: 'grant', id: ids.memberId });
	if (typeof credential.token !== 'string') throw new StationError('MEMBER_CHANGED');
	const call = async (input: object): Promise<unknown> => {
		const response = await fetch(runtime.node + '/v1/member', {
			method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000), body: JSON.stringify(input),
			headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + credential.token },
		});
		if (!response.ok) throw new StationError('PROGRAM_UNAVAILABLE');
		return response.json();
	};
	if (refresh) {
		const hardware = await request(runtime.server + '/api/hardware/status');
		if (hardware.protocol !== 1 || !Array.isArray(hardware.capabilities)) throw new StationError('INCOMPATIBLE');
		const capabilities = hardware.capabilities.map((id: unknown) => ({
			id, effect: id === 'resource.inspect' || id === 'uart.list' || id === 'uart.read' ? 'read' : 'write', cancellable: id === 'resource.reserve',
		}));
		await call({ action: 'publishProgram', catalog: { version: hardware.version, capabilities, resources: [] } });
	}
	const instances = await call({ action: 'programs' });
	if (!Array.isArray(instances)) throw new StationError('INVALID_CATALOG');
	const entry: unknown = instances.find((row: unknown) => record(row) && row.nodeId === ids.nodeId && row.memberId === ids.memberId);
	if (!record(entry) || !entry.available || !record(entry.catalog) || !Array.isArray(entry.catalog.capabilities)) return unavailable;
	return { ...ids, ownerVerified, resources, available: true, capabilities: entry.catalog.capabilities
		.flatMap((item: unknown) => record(item) && typeof item.id === 'string' ? [item.id] : []) };
}
