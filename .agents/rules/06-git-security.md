# Git 与敏感信息

## 提交

- 每完成一个独立、已验证且适合保留的语义单元即可创建本地提交。使用中文 Conventional Commits，以一句话概括改动。
- 按文件或差异块精确暂存。提交前核对 `git diff --cached`，排除无关改动、敏感内容、构建产物和未验证内容。接口变更按[接口契约](10-api.md)同步提交。
- 未经工程师明确同意，禁止推送远程、强制推送、修改或重写历史，以及执行 `git reset --hard`、`git clean -fd`、`git clean -fdx`、`git restore .`、`git checkout -- .` 等可能丢失工作的命令。

## 凭据与配置

- 密钥、Token、密码、私钥、账号、内部地址和个人环境文件不得提交。将本地配置纳入 `.gitignore`，仅用脱敏占位值维护 `.env.example`。
- 开发阶段从 `.env` 加载配置，生产阶段经安全配置渠道加载。日志、测试记录、截图和文档示例同样要脱敏。

分支和交付流程见 [Git 工作流](../../docs/development/git-workflow.md)。
