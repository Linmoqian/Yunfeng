# 云枫 Agent Runtime 的 macOS 开发交接

2026-12-18 · 分支 `codex/durable-runtime` · Windows 交接基线 [eb77aa8](https://github.com/Linmoqian/Yunfeng/commit/eb77aa8420c71ad76eb22f5e25b1b4217225693a)

## 给 Mac 上的 Codex

> 继续当前分支的 Agent Runtime 验收。先读 AGENTS.md 和项目规则索引，检查工作区，再按本文从本地回归开始。先报告首个可复现失败，按公开入口逐项测试驱动修复，把结果写回执行计划。控制费用，默认单代理、本地测试，不调用付费模型。未经工程师另行授权，不启动代理蜂群、不迁移个人数据、不推送或合并。

P0 至 P9 已有实现。以[执行计划](2026-12-17-agent-runtime-execution.md)为唯一进度记录，按验收编号回查[设计规格](../design/2026-12-17-agent-runtime-spec.md)与[总 Issue #14](https://github.com/Linmoqian/Yunfeng/issues/14)。只读取当前步骤需要的章节，遵循[提示词与上下文规则](../../.agents/rules/12-prompt-context.md)。

## 确认代码版本

首次在 Mac 上检出时运行以下命令。已有仓库先检查工作区，保留未提交改动。工作区干净时可用 `git fetch origin`、`git switch codex/durable-runtime` 和 `git pull --ff-only` 接续。

```bash
git clone --branch codex/durable-runtime https://github.com/Linmoqian/Yunfeng.git
cd Yunfeng
git status --short --branch
git merge-base --is-ancestor eb77aa8420c71ad76eb22f5e25b1b4217225693a HEAD
```

最后一条命令返回 0 表示包含交接基线。文档提交会排在基线之后。独立分支已推送，包含本轮 45 个提交及此前的 68 个本地提交。远程 `main` 仍有独立历史，接续时保持当前分支。

## 先做本地回归

从仓库根目录运行。对照环境为 Node.js 24、pnpm 10.34.5、Rust 1.95.0。先核对版本，记录 Mac 的芯片架构和实际版本。以下命令依据[质量工作流](../../.github/workflows/quality.yml)和[工作台测试入口](../../scripts/test-desktop.mjs)整理，尚未在 macOS 实测。

```bash
uname -m
node --version
pnpm --version
rustc --version
pnpm install --frozen-lockfile
pnpm check:docs
pnpm check:quality
pnpm check:types
```

优先补完以下两组。逐条执行，若失败，先保留失败用例、错误和退出码，再做最小修复并复跑原命令。

1. Server 上次主动停止时已有 124 项通过，整套结果未知。先构建测试依赖，再从头运行。
2. Web 组件首轮 165/167。拖拽和事件流修复后对应套件各 3/3，仍需完整复跑。关注 `organizationDrag.test.tsx` 和 `recovery.test.ts`。

```bash
cargo build --locked --manifest-path hardware-service/Cargo.toml
cargo build --locked --manifest-path team-service/Cargo.toml --features node --bin yunfeng-team-node
pnpm --dir server exec tsx --test --test-concurrency=1 "test/*.test.ts"
node scripts/test-desktop.mjs
```

Windows 上预算与恢复联合回归 101/101，科研上下文联合回归 43/43。各组有交叉，不能累加。改动后按[验证规范](verification.md)复核，保持圈复杂度不超过 10、控制流嵌套不超过 3、Rust 认知复杂度不超过 20。

## 在隔离目录检查工作台

在仓库根目录开两个终端。第一个终端启动独立 Server，保留输出的临时目录，便于重启时复用同一份测试数据。不要复制 Windows 的依赖目录、个人数据库或凭据。

```bash
export YUNFENG_RUNTIME_HOME="$(mktemp -d)"
export YUNFENG_DATA_DIR="$YUNFENG_RUNTIME_HOME/data"
export YUNFENG_AGENT_DIR="$YUNFENG_RUNTIME_HOME/agent"
echo "$YUNFENG_RUNTIME_HOME"
pnpm --dir server exec tsx watch src/index.ts --port 18942
```

第二个终端启动 Web。

```bash
YF_API_PROXY=http://127.0.0.1:18942 pnpm --dir yunfeng/web dev --port 5188
```

打开 [本机工作台](http://localhost:5188/)，检查新建科研会话、目标预览和输入框，截图记录实际显示。检查预览后取消，避免发起真实推理。模型配置另见 [Server 说明](../../server/README.md)。

## 验收边界与交付

- 上次真实 Web 任务确认 `mean == 10` 后待办由 1 变为 0，在第 2/20 轮等待样本时停止。该任务数据留在 Windows 隔离目录。Mac 没有这条任务时，用本地夹具重建场景。
- Web 回归通过后，按[桌面调试说明](../../yunfeng/desktop/scripts/dev/README.md)验证 macOS 原生窗口、服务身份、关闭窗口后持续等待和重启恢复。浏览器结果仅覆盖 Web。
- 在执行计划追加日期、平台、命令、通过与失败数量、复现入口和未验证项。真实跨机、实物设备、登录自启动及付费模型实测单列。保留原测试断言，不扩大权限或放宽门禁。
