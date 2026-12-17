/* 按当前电脑检索、分页刷新任务并维护可选择的项目目录
 * Created on 2026-12-17
 * @author: https://github.com/Linmoqian
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { NewTaskOptions, WorkspaceClient } from "../lib/gateway";
import type { TaskState } from "../lib/types";

export function useTasks(client: WorkspaceClient, query: string) {
  const [tasks, setTasks] = useState<TaskState[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const pages = useRef(1);
  const revision = useRef(0);
  const currentQuery = useRef<string | null>(query);

  const refresh = useCallback(async () => {
    if (currentQuery.current !== query) return;
    const id = ++revision.current;
    setLoading(true);
    setError(null);
    try {
      const result = new Map<string, TaskState>();
      let cursor: string | undefined;
      for (let i = 0; i < pages.current; i++) {
        const page = await client.loadTasks({ archived: "false", q: query, cursor, limit: 100 });
        if (id !== revision.current) return;
        for (const t of page.tasks) result.set(t.id, t);
        cursor = page.nextCursor;
        if (!cursor) break;
      }
      const rows = Array.from(result.values());
      setTasks(rows);
      setMore(Boolean(cursor));
      setFolders(previous => [...new Set([...rows.map(t => t.cwd).filter(Boolean), ...previous])]);
    } catch (e) {
      if (id === revision.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (id === revision.current) setLoading(false);
    }
  }, [client, query]);

  useEffect(() => {
    currentQuery.current = query;
    pages.current = 1;
    setTasks([]);
    setMore(false);
    void refresh();
    let timer: number | undefined;
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 160);
    };
    const unsubscribe = client.subscribeTaskSummary(event => {
      if (["task_snapshot", "task_updated", "approval_requested", "runtime_checkpoint", "run_settled", "run_failed"].includes(event.type)) update();
    }, connected => { if (connected) update(); });
    return () => {
      currentQuery.current = null;
      revision.current++;
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [client, query, refresh]);

  const createTask = async (message: string, options: NewTaskOptions) => {
    const { task } = await client.createTask(message, options);
    void refresh();
    return task;
  };

  const loadMore = () => {
    if (!loading && more) {
      pages.current++;
      void refresh();
    }
  };
  return { tasks, folders, loading, error, refresh, more, loadMore, createTask };
}

export type UseTasksResult = ReturnType<typeof useTasks>;
