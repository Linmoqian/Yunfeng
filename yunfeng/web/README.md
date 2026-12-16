# Yunfeng Web

桌面壳与浏览器共用的 React 前端。根目录执行 `pnpm install` 后，使用 `pnpm --dir yunfeng/web dev` 启动，使用 `pnpm --dir yunfeng/web build` 构建。默认将 API 请求代理到本机 8000 端口，可用 `YF_API_PROXY` 覆盖。

[桌面壳](../desktop/README.md) 启动和构建时调用本项目。浏览器模式无法验证原生 IPC。独立官网见 [site](../../site/README.md)。
