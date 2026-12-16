/* 用户消息及助手回复，支持复制和系统分享
 * Created on 2026-12-15
 * @author: https://github.com/Linmoqian
 */
import { useRef, useState } from "react";
import { Copy, Share2 } from "lucide-react";
import type { SessionMessage } from "@/lib/types";
import { MessageBody, ThinkingBlocks } from "./Markdown";

interface MessageRowProps {
  message: SessionMessage;
  streaming: boolean;
}

export function MessageRow({ message, streaming }: MessageRowProps) {
  const body = useRef<HTMLDivElement>(null);
  const [feedback, setFeedback] = useState("");
  const exportText = async (share: boolean) => {
    const text = body.current?.innerText.trim();
    if (!text) return;
    try {
      if (share) await navigator.share({ text });
      else await navigator.clipboard.writeText(text);
      setFeedback(share ? "" : "已复制");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setFeedback(share ? "分享失败" : "请长按文字复制");
    }
  };
  if (message.role === "user") {
    const text = typeof message.content === "string" ? message.content : "";
    // 历史数据可能存在空 content 的用户消息，渲染空气泡会产生无意义圆点。
    if (text.trim() === "") return null;
    return (
      <div className="message-row is-user">
        <div className="message-bubble">{text}</div>
      </div>
    );
  }

  return (
    <div className="message-row is-assistant">
      <div className="message-content">
        <ThinkingBlocks content={message.content} />
        <div className="message-bubble" ref={body}>
          <MessageBody message={message} />
          {streaming && <span className="cursor-blink" />}
        </div>
        {!streaming && message.role === "assistant" && <div className="reply-tools">
          <button title="复制回复" onClick={() => void exportText(false)}><Copy size={15} /></button>
          {typeof navigator.share === "function" &&
            <button title="分享回复" onClick={() => void exportText(true)}><Share2 size={15} /></button>}
          <span role="status">{feedback}</span>
        </div>}
      </div>
    </div>
  );
}
