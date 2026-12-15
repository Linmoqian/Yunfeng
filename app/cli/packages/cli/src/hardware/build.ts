// 限定已登记命令，使用新输出目录生成带代码状态和工具摘要的固件清单。
// Created on 2026-12-15
// @author: https://github.com/Linmoqian
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { record, StationError } from './installation.js';

const exec=promisify(execFile);
const hash=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
const invalid=()=>new StationError('INVALID_RECIPE');
type FileSpec={name:string;address:number};
type Recipe={cwd:string;program:string;args:string[];marker:string;board:string;files:FileSpec[]};

function parse(value:unknown):Recipe {
	if (!record(value) || Object.keys(value).length!==6 || typeof value.cwd!=='string' || !isAbsolute(value.cwd)
		|| typeof value.program!=='string' || !isAbsolute(value.program) || !Array.isArray(value.args)
		|| value.args.length>64 || !value.args.every(arg=>typeof arg==='string' && !arg.includes('\0'))
		|| typeof value.marker!=='string' || !/^[\x20-\x7e]{1,128}$/.test(value.marker) || !value.marker.includes('{build}')
		|| (value.board!=='STM32F407' && value.board!=='ESP32-S3') || !Array.isArray(value.files)
		|| (value.board==='STM32F407' ? value.files.length!==1 : value.files.length<3 || value.files.length>8)) throw invalid();
	const files=value.files.map(row=>{
		if (!record(row) || Object.keys(row).length!==2 || typeof row.name!=='string'
			|| !/^[a-zA-Z0-9_-]{1,80}\.bin$/.test(row.name) || typeof row.address!=='number'
			|| !Number.isSafeInteger(row.address) || row.address<0) throw invalid();
		return {name:row.name,address:row.address};
	}).sort((a,b)=>a.address-b.address);
	if (new Set(files.map(file=>file.name.toLowerCase())).size!==files.length) throw invalid();
	return {cwd:value.cwd,program:value.program,args:value.args,board:value.board,marker:value.marker,files};
}

async function source(cwd:string) {
	const git=async(...args:string[])=>(await exec('git',['-c','core.fsmonitor=false',...args],{
		cwd,encoding:'buffer',windowsHide:true,maxBuffer:16*1024*1024,timeout:30000})).stdout;
	const revision=(await git('rev-parse','--verify','HEAD')).toString().trim();
	if (!/^[0-9a-f]{40,64}$/.test(revision)
		|| await realpath((await git('rev-parse','--show-toplevel')).toString().trim())!==cwd) throw invalid();
	const delta=createHash('sha256').update(await git('diff','--no-ext-diff','--no-textconv','--binary','HEAD','--'));
	const others=(await git('ls-files','--others','--exclude-standard','-z')).toString().split('\0').filter(Boolean);
	if (others.length>2048) throw invalid();
	for (const file of others) {
		const path=join(cwd,file);
		const info=await lstat(path);
		if (!info.isFile() || info.size>16777216 || await realpath(path)!==resolve(path)
			|| /(^|[\\/])(\.env(\..*)?|[^\\/]+\.(key|pem))$/i.test(file)) throw invalid();
		delta.update(JSON.stringify([file,hash(await readFile(path))]));
	}
	return {revision,changes:delta.digest('hex')};
}

async function outputs(dir:string,recipe:Recipe) {
	const files=[];
	let next=recipe.board==='STM32F407'?0x08000000:0;
	const limit=next+(recipe.board==='STM32F407'?1024*1024:16*1024*1024);
	for (const spec of recipe.files) {
		const path=join(dir,spec.name);
		const info=await lstat(path).catch(()=>undefined);
		if (!info?.isFile() || !info.size || info.nlink!==1 || await realpath(path)!==resolve(path)) {
			throw new StationError('MISSING_ARTIFACT');
		}
		if (spec.address<next || spec.address+info.size>limit) throw new StationError('IMAGE_RANGE');
		const data=await readFile(path);
		if (data.length!==info.size) throw new StationError('ARTIFACT_CHANGED');
		files.push({...spec,bytes:data.length,digest:hash(data)});
		next=spec.address+data.length;
	}
	return files;
}

export async function build(home:string,options:Map<string,string>,input?:unknown) {
	const project=options.get('--project');
	if (!project || !/^[a-z0-9_-]{1,64}$/.test(project)) throw invalid();
	const recipes=join(home,'recipes');
	const path=join(recipes,'project-'+project+'.json');
	if (input!==undefined) {
		const spec=parse(input);
		spec.cwd=await realpath(spec.cwd);
		spec.program=await realpath(spec.program);
		const toolDigest=hash(await readFile(spec.program));
		await mkdir(recipes,{recursive:true,mode:0o700});
		await writeFile(path,JSON.stringify({spec,toolDigest}),{flag:'wx',mode:0o600});
		return {project,board:spec.board,toolDigest,recipeDigest:hash(JSON.stringify(spec))};
	}
	const taskId=options.get('--task'),id=options.get('--id');
	if (!taskId || !id || ![taskId,id].every(x=>/^[a-zA-Z0-9_-]{1,96}$/.test(x))) throw invalid();
	const saved=JSON.parse(await readFile(path,'utf8'));
	const spec=parse(saved.spec);
	const {cwd,program}=spec;
	const toolDigest=hash(await readFile(program));
	if (toolDigest!==saved.toolDigest || await realpath(cwd)!==cwd) throw new StationError('COMPONENT_CHANGED');
	const root=join(home,'builds',project,'task-'+taskId);
	await mkdir(root,{recursive:true,mode:0o700});
	const dir=join(await realpath(root),'build-'+id);
	try { await mkdir(dir,{mode:0o700}); }
	catch(error) { if (record(error) && error.code==='EEXIST') throw new StationError('BUILD_EXISTS'); throw error; }
	try {
		const before=await source(cwd);
		const config={cwd,windowsHide:true,timeout:300000,maxBuffer:8*1024*1024,shell:false};
		const version=(await exec(program,['--version'],config)).stdout.split(/\r?\n/)[0]?.trim();
		if (!version || version.length>200) throw invalid();
		const env={...process.env,YUNFENG_BUILD_ID:id,YUNFENG_BUILD_DIR:dir};
		const args=spec.args.map(arg=>arg.replaceAll('{out}',()=>dir).replaceAll('{build}',()=>id));
		await exec(program,args,{...config,env});
		const files=await outputs(dir,spec);
		if (JSON.stringify(before)!==JSON.stringify(await source(cwd))) throw new StationError('SOURCE_CHANGED');
		const manifest={state:'built',version:1,project,taskId,id,board:spec.board,marker:spec.marker.replaceAll('{build}',id),
			...before,toolDigest,toolVersion:version,recipeDigest:hash(JSON.stringify(spec)),files};
		await writeFile(join(dir,'manifest.json'),JSON.stringify(manifest),{flag:'wx',mode:0o600});
		return manifest;
	} catch (error) {
		const failure=error instanceof StationError?error:new StationError('BUILD_FAILED');
		await writeFile(join(dir,'failure.json'),JSON.stringify({id,project,taskId,error:failure.message}),{flag:'wx',mode:0o600});
		throw failure;
	}
}

/** 发送前重新读取登记和实际产物。只投递本轮的固件字节与必要元数据。 */
export async function packaged(home:string,options:Map<string,string>) {
	const project=options.get('--project'),taskId=options.get('--task'),id=options.get('--id');
	if (!project || !/^[a-z0-9_-]{1,64}$/.test(project) || !id || !taskId
		|| ![id,taskId].every(s=>/^[a-zA-Z0-9_-]{1,96}$/.test(s))) throw invalid();
	const dir=join(home,'builds',project,'task-'+taskId,'build-'+id);
	try {
		const record=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
		const {spec,toolDigest}=JSON.parse(await readFile(join(home,'recipes','project-'+project+'.json'),'utf8'));
		const recipe=parse(spec);
		if (record.state!=='built' || record.version!==1 || record.taskId!==taskId || record.id!==id
			|| record.project!==project || record.board!==recipe.board || record.marker!==recipe.marker.replaceAll('{build}',id)
			|| record.recipeDigest!==hash(JSON.stringify(recipe)) || record.toolDigest!==toolDigest
			|| JSON.stringify(record.files)!==JSON.stringify(await outputs(dir,recipe))) throw invalid();
		const data=[];
		for (const file of record.files) {
			const bytes=await readFile(join(dir,file.name));
			if (bytes.length!==file.bytes || hash(bytes)!==file.digest) throw invalid();
			data.push(bytes);
		}
		const {version,board,recipeDigest,revision,changes,marker,files}=record;
		return {bytes:Buffer.concat(data),manifest:{version,id,taskId,project,board,recipeDigest,revision,changes,marker,toolDigest,files}};
	} catch { throw new StationError('ARTIFACT_CHANGED'); }
}
