/* 在任务看板内用单行标题创建任务。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { Button, Input } from "antd";
import { X } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import styles from "./QuickTaskCreate.module.css";

export const QUICK_TASK_CREATE_ID = "quick-task-create";
export const QUICK_TASK_TITLE_ID = "quick-task-title";

export function QuickTaskCreate({ onCreate, onClose }: {
  onCreate: (title: string) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitted = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = title.trim();
    if (!name || submitted.current) return;
    submitted.current = true;
    setSaving(true);
    setError(null);
    try {
      await onCreate(name);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "创建任务失败，请重试。");
    } finally {
      submitted.current = false;
      setSaving(false);
    }
  }

  return (
    <form
      id={QUICK_TASK_CREATE_ID}
      aria-label="新建看板任务"
      className={styles.form}
      onSubmit={(event) => void submit(event)}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.stopPropagation();
        if (!submitted.current) onClose();
      }}
    >
      <div className={styles.row}>
        <Input
          id={QUICK_TASK_TITLE_ID}
          aria-label="任务名称"
          aria-describedby={error ? `${QUICK_TASK_CREATE_ID}-error` : undefined}
          placeholder="输入任务名称"
          maxLength={60}
          autoComplete="off"
          autoFocus
          readOnly={saving}
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
          }}
        />
        <Button type="primary" htmlType="submit" loading={saving} disabled={!title.trim()}>创建</Button>
        <Button type="text" icon={<X size={16} />} aria-label="取消新建任务" disabled={saving} onClick={onClose} />
      </div>
      {error && <p className={styles.error} id={`${QUICK_TASK_CREATE_ID}-error`} role="alert">{error}</p>}
    </form>
  );
}
