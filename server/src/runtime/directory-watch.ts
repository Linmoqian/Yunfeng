// 让同一目录的工作流与科研文件观察共用一个操作系统监听。
// Created on 2026-12-17
// @author: https://github.com/Linmoqian
import { watch, type FSWatcher } from "node:fs";
import { resolve } from "node:path";

interface Subscriber {
  changed(file: string | null): void;
  failed(error: Error): void;
}

interface Directory {
  watcher: FSWatcher;
  subscribers: Set<Subscriber>;
}

const directories = new Map<string, Directory>();
export const watchedDirectories = () => directories.size;

function open(target: string): Directory {
  const subscribers = new Set<Subscriber>();
  const watcher = watch(target, { persistent: false }, (_, file) => {
    for (const listener of [...subscribers]) listener.changed(file);
  });
  watcher.on("error", error => {
    if (directories.get(target)?.watcher === watcher) directories.delete(target);
    watcher.close();
    for (const listener of [...subscribers]) listener.failed(error);
    subscribers.clear();
  });
  const directory = { watcher, subscribers };
  directories.set(target, directory);
  return directory;
}

/** 目录事件不传递文件内容。每个订阅者仍按自身权限、路径和版本独立复查。 */
export function watchDirectory(path: string, listener: Subscriber) {
  const target = resolve(path);
  const directory = directories.get(target) ?? open(target);
  directory.subscribers.add(listener);
  return () => {
    if (!directory.subscribers.delete(listener) || directory.subscribers.size) return;
    directory.watcher.close();
    if (directories.get(target) === directory) directories.delete(target);
  };
}
