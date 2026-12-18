/* 错误到设置的明确映射；未知错误不推断处理目的地。
 * Created on 2026-10-28
 * @author: https://github.com/Linmoqian
 */
export interface SettingsTarget {
  section: "model" | "network";
  provider?: string;
}

export function settingsForError(reason: string, provider?: string): SettingsTarget | null {
  if (/no api key|invalid[_ -]?api[_ -]?key|api key.*(?:missing|invalid)|unauthorized|authentication|\b401\b|模型.*(?:不存在|不可用)|凭据|密钥|model.*(?:not found|not available)/i.test(reason)) {
    return { section: "model", provider };
  }
  if (/failed to fetch|fetch failed|network|econnrefused|econnreset|enotfound|etimedout|timed? ?out|timeout|连接|网络|超时|代理|proxy|certificate/i.test(reason)) {
    return { section: "network", provider };
  }
  return null;
}
