# Yunfeng 移动端薄客户端

移动端薄客户端：**只做 UI 与 API 调用，设备内不启动任何后端进程**。

- Agent 任务 / 对话：HTTP/SSE 直连电脑侧 `yunfeng-gateway`（Bearer token；SSE 断线按 `Last-Event-ID` 自动补发）。
- 远程屏幕：独立配对后通过移动后端管理 RustDesk，跳转外部客户端。
- 推送通知：Tauri 运行时走系统通知插件，浏览器预览回退 Web Notification；任务完成 / 失败 / 待审批在页面隐藏时提醒。

## 运行

```bash
pnpm install
pnpm dev        # 浏览器预览（Vite，1420 端口）
pnpm tauri dev  # Tauri 桌面壳（用于桌面形态验证与系统通知）
pnpm build      # tsc + Vite 构建
```

未配置时可手动选择「体验演示」，或配置网关地址与 token（取自电脑端启动日志 `YF_GATEWAY_READY <host> <port> <token> <upstream>`，或用桌面托盘「复制连接信息」）。

## 结构

```
src/
  App.tsx        装配与 hooks 调用，不持有领域业务 state
  hooks/         数据层单一来源（useGateway / useTasks / useTask / useModels / useRemoteDesktop / useNotifications）
  lib/           纯逻辑：gateway.ts（HTTP/SSE 客户端）、taskEvents.ts（事件归约）、approvals.ts、notifications.ts、types.ts（契约镜像）
  components/    展示组件，只接收 props 与 hooks 返回值
```

## 验证

```bash
npm test           # Vitest：GatewayClient、事件归约、审批映射、通知文案
pnpm build      # 类型检查 + 构建
pnpm check:api  # 对真实网关做 API 联通检测（需网关已启动并配置 token）
```

契约与设计见仓库根目录 `README.md`、`docs/api/gateway.md` 与 `docs/design/yunfeng-mobile-*.md`。

## 手机与平板工作区

手机优先打开最近更新的对话，没有任务时直接显示新会话。点左上角菜单或从左边缘向右滑，当前对话右移，露出设备和项目侧栏。收起侧栏保留对话、审批和草稿。宽度超过 760px 时常驻分栏。侧栏的「看板」和「团队」使用与设备一致的图标行，打开后沿用会话顶栏展示视图名称、当前电脑和演示标记，可互相切换，共用当前电脑的任务、搜索条件和分页。点击任务返回对应会话，返回侧栏保留原草稿。搜索使用当前电脑的未归档任务和游标分页。新建时可选已有目录与模型，首次发送才提交。切换任务时保留草稿和返回位置。

电脑入口可切换一台已配置电脑和两台内存演示电脑。看板按任务状态分组，手机使用分组列表，平板横向分列。团队成员沿用桌面端姓名和职责分两行的布局。移动网关尚未开放团队数据，真实电脑的团队、文件和终端入口需要先明确切换至演示电脑。样例始终标明「演示数据」，可试用审批、任务看板、按成员查看与分配任务、文件预览和预设命令回显，刷新清空，不接入真实文件、进程或通知。
