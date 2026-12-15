// 无窗口设备站前台管理团队节点和 Server，任一子进程退出后回收另一端。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { load, record, StationError, verify } from './installation.js';
import { inspect, local, running } from './runtime.js';
import { program } from './program.js';
import { relay } from './remote.js';

type Child = ChildProcessByStdio<null, Readable, null>;

function launch(file: string, args: string[], home: string) {
	const child: Child = spawn(file, args, { cwd: home, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
		env: { ...process.env, YUNFENG_RUNTIME_HOME: home, YUNFENG_DATA_DIR: join(home, 'data'),
			YUNFENG_AGENT_DIR: join(home, 'agent'), HOME: home, USERPROFILE: home } });
	const exit = new Promise<number | null>(done => {
		child.once('error', () => done(null));
		child.once('close', done);
	});
	const lines = createInterface({ input: child.stdout });
	const ready = (accept: (line: string) => boolean) => new Promise<string>((done, fail) => {
		const timeout = setTimeout(() => fail(new StationError('START_TIMEOUT')), 30000);
		lines.on('line', line => {
			if (accept(line)) { clearTimeout(timeout); done(line); }
		});
		void exit.then(() => { clearTimeout(timeout); fail(new StationError('CHILD_EXIT')); });
	});
	return { child, exit, ready };
}

export async function start(home: string) {
	if (await running(home)) throw new StationError('ALREADY_RUNNING');
	const setup = await load(home);
	for (const entry of Object.values(setup)) {
		if (await verify(entry) !== 'verified') throw new StationError('COMPONENT_CHANGED');
	}
	const node = launch(setup.node.path, ['--data-dir', join(home, 'team'), '--name', '云枫硬件站'], home);
	let server: ReturnType<typeof launch> | undefined;
	let published = false;
	let disconnect: (() => void) | undefined;
	let renewal: NodeJS.Timeout | undefined;
	const stop = () => { node.child.kill(); server?.child.kill(); };
	process.once('SIGINT', stop);
	process.once('SIGTERM', stop);
	try {
		const identity: unknown = JSON.parse(await node.ready(line => line.startsWith('{')));
		if (!record(identity) || !local(identity.address) || typeof identity.id !== 'string') throw new StationError('NODE_INVALID');
		server = launch(process.execPath, [setup.server.path, '--port', '0', '--hardware-bin', setup.hardware.path, '--station-home', home], home);
		const message = await server.ready(line => /^PI_SERVER_READY \d+$/.test(line));
		const httpPort = Number(message.slice('PI_SERVER_READY '.length));
		if (httpPort < 1 || httpPort > 65535) throw new StationError('PORT_UNAVAILABLE');
		if (!node.child.pid || !server.child.pid) throw new StationError('CHILD_EXIT');
		const runtime = { node: identity.address, nodeId: identity.id, nodePid: node.child.pid, serverPid: server.child.pid,
			server: 'http://127.0.0.1:' + httpPort };
		const status = await inspect(home, runtime);
		await program(home, runtime, true);
		let refreshing = false;
		renewal = setInterval(async () => {
			if (refreshing) return;
			refreshing = true;
			try { await program(home, runtime, true); }
			catch { console.error(JSON.stringify({ error: 'PROGRAM_REFRESH_FAILED' })); }
			finally { refreshing = false; }
		}, 20000);
		await writeFile(join(home, 'runtime.json'), JSON.stringify(runtime), { mode: 0o600 });
		published = true;
		disconnect = relay(home,runtime);
		console.log(JSON.stringify(status));
		const result = await Promise.race([node.exit, server.exit]);
		if (result !== 0) throw new StationError('CHILD_EXIT');
		return { running: false };
	} finally {
		clearInterval(renewal);
		disconnect?.();
		process.off('SIGINT', stop);
		process.off('SIGTERM', stop);
		if (published) await rm(join(home, 'runtime.json'), { force: true });
		stop();
		await Promise.all([node.exit, server?.exit]);
	}
}
