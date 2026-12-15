// 登记无窗口设备端组件，校验可执行文件完整性并通过私有管道自检。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { execFile } from 'node:child_process';

export class StationError extends Error {}
type Component = { path: string; digest: string };
export type Installation = { server: Component; node: Component; hardware: Component };

export function record(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function checksum(path: string): Promise<string> {
	const hash = createHash('sha256');
	for await (const chunk of createReadStream(path)) hash.update(chunk);
	return hash.digest('hex');
}

async function component(file?: string): Promise<Component> {
	if (!file || !isAbsolute(file)) throw new StationError('ABSOLUTE_PATH_REQUIRED');
	const path = await realpath(file);
	return { path, digest: await checksum(path) };
}

export async function install(home: string, options: Map<string,string>) {
	const setup: Installation = {
		server: await component(options.get('--server')),
		node: await component(options.get('--node-bin')),
		hardware: await component(options.get('--hardware-bin')),
	};
	await mkdir(home, { recursive: true, mode: 0o700 });
	try {
		await writeFile(join(home, 'installation.json'), JSON.stringify({ kind: 'yunfeng-station-v1', ...setup }), { flag: 'wx', mode: 0o600 });
	} catch (error) {
		if (record(error) && error.code === 'EEXIST') throw new StationError('ALREADY_INSTALLED');
		throw error;
	}
	return { installed: true };
}

function parseComponent(input: unknown): Component {
	if (!record(input) || typeof input.path !== 'string' || !isAbsolute(input.path)
		|| typeof input.digest !== 'string' || !/^[a-f0-9]{64}$/.test(input.digest)) {
		throw new StationError('INVALID_INSTALLATION');
	}
	return { path: input.path, digest: input.digest };
}

export async function load(home: string): Promise<Installation> {
	const data: unknown = JSON.parse(await readFile(join(home, 'installation.json'), 'utf8'));
	if (!record(data) || data.kind !== 'yunfeng-station-v1') throw new StationError('INVALID_INSTALLATION');
	return { server: parseComponent(data.server), node: parseComponent(data.node), hardware: parseComponent(data.hardware) };
}

export async function verify(entry: Component) {
	try {
		return (await checksum(entry.path)) === entry.digest ? 'verified' : 'changed';
	} catch { return 'unreadable'; }
}

function probe(file: string): Promise<{ protocol: number; version: string }> {
	return new Promise((done, fail) => {
		const env = { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP };
		const proc = execFile(file, [], { env, windowsHide: true, timeout: 5000, maxBuffer: 65536 }, (err, output) => {
			if (!err) {
				try {
					const reply: unknown = JSON.parse(output);
					if (record(reply) && reply.id === 'doctor' && record(reply.result)
						&& reply.result.protocol === 1 && typeof reply.result.version === 'string') {
						return done({ protocol: 1, version: reply.result.version });
					}
				} catch { /* 非协议输出不可展示 */ }
			}
			fail(new StationError('INVALID_HANDSHAKE'));
		});
		proc.stdin?.on('error', fail);
		proc.stdin?.end('{"id":"doctor","action":"hello","protocol":1}\n');
	});
}

export async function uninstall(home: string) {
	await load(home);
	await unlink(join(home, 'installation.json'));
	return { installed: false };
}

export async function doctor(home: string) {
	const setup = await load(home).catch((error: unknown) => {
		if (record(error) && error.code === 'ENOENT') return null;
		throw error;
	});
	if (!setup) return { installed: false };
	const hardware = await verify(setup.hardware);
	const info = hardware === 'verified' ? await probe(setup.hardware.path) : {};
	return {
		installed: true,
		components: {
			server: { state: await verify(setup.server) },
			node: { state: await verify(setup.node) },
			hardware: { state: hardware, ...info },
		},
		tools: { openocd: { state: 'unconfigured' }, esptool: { state: 'unconfigured' }, pcan: { state: 'unconfigured' } },
	};
}
