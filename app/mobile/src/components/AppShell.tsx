/* 根据可用宽度在单页导航与主从分栏之间切换
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import type { ReactNode } from "react";
import { motion } from "motion/react";
import { MapleMark } from "./MapleMark";

interface Props {
  board: boolean;
  home: ReactNode;
  page: string;
  children: ReactNode;
}

export function AppShell({ home, board, page, children }: Props) {
  return <div className={"app-shell workspace" + (board ? " showing-board" : "") + (page ? " showing-detail" : "")}>
    {home}
    <motion.main className="main-content" key={page}
      initial={{ opacity: 0, x: 6 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.16 }}>
      {children || <div className="empty-state"><MapleMark size={44} /><h2>选择或新建任务</h2>
        <p>从左侧项目中打开对话。</p></div>}
    </motion.main>
  </div>;
}
