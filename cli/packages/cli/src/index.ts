#!/usr/bin/env node
/**
 * @yunfeng/cli 入口，区分无窗口硬件管理与交互界面。
 * Created on 2026-12-16
 * @author: https://github.com/Linmoqian
 */
import { pathToFileURL } from 'node:url';
import { existsSync, realpathSync } from 'node:fs';
import { main } from './app.js';

export { createApp, main, type CliApp, type CliScreenMode, type CliTui, type CreateAppOptions } from './app.js';
export { COMMAND_SPECS, HELP_TEXT, parseCommand, runCommand, type CommandServices } from './commands.js';

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
	if (process.argv[2] === '--help' || process.argv[2] === '-h') {
		console.log('yunfeng                启动交互终端\nyunfeng hardware help  查看设备站命令');
	} else if (process.argv[2] === 'hardware') {
		const { hardware } = await import('./hardware/command.js');
		await hardware(process.argv.slice(3));
	} else {
		main();
	}
}
