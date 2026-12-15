// 设备端命令仅输出结构化结果，错误不回显路径或凭据。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { isAbsolute } from 'node:path';
import { doctor, install, StationError, uninstall } from './installation.js';
import { manage, running } from './runtime.js';
import { start } from './start.js';

async function execute([action, ...args]: string[]) {
	if (!action || action === 'help') return {
		usage: 'yunfeng hardware <install|doctor|start|status|stop|uninstall> --home <absolute-directory>',
		install: '--server <index.js> --node-bin <yunfeng-team-node> --hardware-bin <yunfeng-hardware>',
	};
	const options = new Map<string,string>();
	for (let i = 0; i < args.length; i += 2) {
		const key = args[i], value = args[i + 1];
		if (!key || !value || options.has(key) || !['--home','--server','--node-bin','--hardware-bin'].includes(key)) {
			throw new StationError('INVALID_ARGUMENT');
		}
		options.set(key, value);
	}
	const home = options.get('--home');
	if (!home || !isAbsolute(home)) throw new StationError('ABSOLUTE_HOME_REQUIRED');
	if (action === 'install') return install(home, options);
	if (action === 'uninstall') {
		if (await running(home)) throw new StationError('STOP_REQUIRED');
		return uninstall(home);
	}
	if (action === 'doctor') return doctor(home);
	if (action === 'start') return start(home);
	if (action === 'status' || action === 'stop') return manage(home, action);
	throw new StationError('UNKNOWN_ACTION');
}

/** 直接运行时由 CLI 分派，参数校验失败以非零退出码结束。 */
export async function hardware(args: string[]) {
	try {
		console.log(JSON.stringify(await execute(args)));
	} catch (error) {
		const code = error instanceof StationError ? error.message : 'STATION_FAILED';
		console.error(JSON.stringify({ error: code }));
		process.exitCode = 1;
	}
}
