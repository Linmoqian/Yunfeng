/* 通过可操作的成员示意图说明协作分工，不生成模拟成员。
 * Created on 2026-12-18
 * @author: https://github.com/Linmoqian
 */
import { MessagesSquare } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { MemberKindIcon } from "./MemberKindIcon";
import styles from "./TeamIntroduction.module.css";

const roles = [
  { kind: "human", label: "人类", detail: "提出目标，分配工作，确认最终结果。", path: "M80 47 C160 47 139 113 220 113" },
  { kind: "agent", label: "Agent", detail: "整理上下文，拆解任务，向团队汇报进展。", path: "M360 47 C280 47 301 113 220 113" },
  { kind: "program", label: "程序", detail: "执行约定的脚本，返回日志和运行结果。", path: "M80 179 C160 179 139 113 220 113" },
  { kind: "robot", label: "实体机器人", detail: "连接实际设备，在授权范围内执行动作。", path: "M360 179 C280 179 301 113 220 113" },
] as const;

const spring = { type: "spring", stiffness: 330, damping: 25 } as const;

export function TeamIntroduction({ available }: { available: boolean }) {
  const [selected, select] = useState(0);
  const reduced = useReducedMotion();
  const active = roles[selected];
  return <div className={styles.intro}>
    <h3>团队协作</h3>
    <p>{available ? "在通讯录中新建团队，或接受邀请加入团队。" : "在云枫桌面端创建或加入团队。"}</p>
    <div className={styles.map} role="group" aria-label="查看成员分工" data-kind={active.kind}>
      <svg viewBox="0 0 440 226" preserveAspectRatio="none" aria-hidden="true">
        {roles.map(role => <path key={role.kind} d={role.path} />)}
        <motion.path key={active.kind} className={styles.route} d={active.path}
          initial={reduced ? false : { pathLength: 0 }} animate={{ pathLength: 1 }}
          transition={{ duration: reduced ? 0 : .4, ease: "easeInOut" }} />
      </svg>
      <div className={styles.hub}>
        <motion.div key={active.kind} initial={reduced ? false : { scale: .88 }}
          animate={{ scale: 1 }} transition={{ ...spring, delay: .26 }}>
          <MessagesSquare size={30} strokeWidth={1.65} />
        </motion.div>
      </div>
      {roles.map(({ kind, label }, index) => <button type="button" key={kind} aria-pressed={selected === index}
        className={styles.node} data-kind={kind} onClick={() => select(index)}>
        <motion.span whileHover={reduced ? undefined : { y: -3 }} whileTap={reduced ? undefined : { scale: .91 }}
          animate={{ scale: selected === index && !reduced ? 1.1 : 1 }} transition={spring}>
          <MemberKindIcon kind={kind} size={23} />
        </motion.span>
        {label}
      </button>)}
    </div>
    <div className={styles.detail} aria-live="polite" aria-atomic="true">
      <AnimatePresence mode="wait" initial={false}>
        <motion.p key={active.kind} initial={{ opacity: 0, y: reduced ? 0 : 5 }} animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: reduced ? 0 : -4 }} transition={{ duration: reduced ? 0 : .13 }}>
          <strong>{active.label}</strong>{active.detail}
        </motion.p>
      </AnimatePresence>
    </div>
  </div>;
}
