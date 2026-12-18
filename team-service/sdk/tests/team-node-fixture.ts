/* 在 Windows 和 Unix 上从指定构建目录运行真实团队节点测试。
 * Created on 2026-11-30
 * @author: https://github.com/Linmoqian
 */
import { fileURLToPath } from "node:url";

const filename = process.platform === "win32" ? "yunfeng-team-node.exe" : "yunfeng-team-node";
export const teamNodeBinary = process.env.YUNFENG_TEAM_NODE_BIN || fileURLToPath(new URL("../../target/debug/" + filename, import.meta.url));
