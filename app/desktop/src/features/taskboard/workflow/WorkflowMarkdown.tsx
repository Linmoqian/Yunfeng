/* 使用任务看板既有的 Markdown 渲染依赖展示模型结果和工作流报告。
 * Created on 2026-12-03
 * @author: https://github.com/Linmoqian
 */
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import styles from "./WorkflowRunPanel.module.css";

export function WorkflowMarkdown({ content }: { content: string }) {
  return <div className={styles.markdown}>
    <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={["img"]}
      components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>
      {content}
    </ReactMarkdown>
  </div>;
}
