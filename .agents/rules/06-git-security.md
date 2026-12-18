# Git 与敏感信息

- 每完成一个独立且已验证的语义单元可创建本地提交，使用中文 Conventional Commits 一句话概括改动。按文件或差异块精确暂存，提交前核对 `git diff --cached`，排除无关改动、构建产物与未验证内容。
- 未经工程师明确同意，禁止推送远程、强推、改写历史，或执行 `git reset --hard`、`git clean -fd`/`-fdx`、`git restore .`、`git checkout -- .` 等会丢失工作的命令。
- 密钥、Token、密码、私钥、账号、内部地址和个人环境文件禁止入库（仅用脱敏占位值维护 `.env.example`）；日志、测试记录、截图和文档示例同样须脱敏。详见 [Git 工作流](../../docs/development/git-workflow.md)。
