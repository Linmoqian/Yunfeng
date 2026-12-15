// 只发送指定文件的内容和校验信息，支持按缺失编号续传。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { StationError } from './installation.js';
import { deliver } from './remote.js';
import { packaged } from './build.js';
import type { Runtime } from './runtime.js';

const block = 48 * 1024;
const hash = (bytes:Buffer) => createHash('sha256').update(bytes).digest('hex');

export async function transfer(home:string, runtime:Runtime, command:string, options:Map<string,string>) {
	const target = {taskId:options.get('--task'), id:options.get('--id'), delegationId:options.get('--delegation'),
		project:options.get('--project'), resource:options.get('--resource')};
	if (command === 'transfer-status') return deliver(home,runtime,options,{method:command,...target});
	const part=options.get('--part');
	const packet=command==='publish'?await packaged(home,options):undefined;
	const bytes=packet?.bytes??await readSelected(options.get('--file'));
	const count = Math.ceil(bytes.length/block);
	if (part !== undefined && (!/^\d{1,3}$/.test(part) || Number(part)>=count)) throw new StationError('INVALID_ARGUMENT');
	const digest = hash(bytes);
	let receipt;
	for (let index=Number(part ?? 0);index<count;index++) {
		const chunk = bytes.subarray(index*block,(index+1)*block);
		receipt = await deliver(home,runtime,options,{...target,method:'put',index,digest,bytes:bytes.length,
			...(packet ? {manifest:packet.manifest} : {}),chunkDigest:hash(chunk),content:chunk.toString('base64')});
		if (part !== undefined || receipt.state !== 'receiving') break;
	}
	return receipt;
}

async function readSelected(path:string|undefined) {
	if (!path || !isAbsolute(path)) throw new StationError('INVALID_ARGUMENT');
	const file = await open(path,'r');
	let bytes:Buffer;
	try {
		const stat = await file.stat();
		if (!stat.isFile() || stat.size < 1 || stat.size > 16777216) throw new StationError('INVALID_ARGUMENT');
		bytes = Buffer.alloc(stat.size);
		for (let offset=0;offset<bytes.length;) {
			const {bytesRead} = await file.read(bytes,offset,bytes.length-offset,offset);
			if (!bytesRead) throw new StationError('INVALID_ARGUMENT');
			offset+=bytesRead;
		}
		if ((await file.stat()).size !== bytes.length) throw new StationError('INVALID_ARGUMENT');
	} finally { await file.close(); }
	return bytes;
}
