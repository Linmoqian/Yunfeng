/* 按需读取 Rust 管理的本地图片，用于缩略图、原图和文稿预览。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { ImageIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePaperContext } from "../hooks/usePaperWriting";

export function PaperAssetImage({ src, alt, thumbnail = false }: { src?: string; alt?: string; thumbnail?: boolean }) {
  const { materials } = usePaperContext();
  const id = src?.match(/^paper-asset:([0-9a-f-]{36})$/)?.[1];
  const uri = id ? materials.urls[id] : undefined;
  const placeholder = useRef<HTMLSpanElement>(null);
  const [nearViewport, setNearViewport] = useState(false);

  useEffect(() => {
    if (!thumbnail || uri || !placeholder.current) return;
    if (typeof IntersectionObserver === "undefined") { setNearViewport(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setNearViewport(true); observer.disconnect(); }
    }, { rootMargin: "96px" });
    observer.observe(placeholder.current);
    return () => observer.disconnect();
  }, [thumbnail, uri]);

  useEffect(() => {
    if (id && !uri && (!thumbnail || nearViewport)) void materials.load(id);
  }, [id, uri, thumbnail, nearViewport]);

  if (thumbnail) return uri
    ? <img src={uri} alt="" loading="lazy" decoding="async" />
    : <span ref={placeholder}><ImageIcon size={17} aria-hidden="true" /></span>;
  if (!id) return <span>仅支持已导入的本机图片</span>;
  return uri ? <img src={uri} alt={alt ?? "论文图片"} decoding="async" /> : <span role="status">正在读取图片…</span>;
}
