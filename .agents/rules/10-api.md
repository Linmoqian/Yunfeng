# 接口契约与兼容性

- Tauri IPC 与后端 API 按[接口文档模板](../../docs/development/api-documentation.md)记录在 [docs/api/](../../docs/api/)，说明输入输出、权限、错误、副作用与兼容性，示例须脱敏。
- 接口变更在同一提交内同步实现、类型、测试和对应文档，并验证合法/非法输入、权限边界与旧调用兼容。
- 变更外部接口或持久化格式先按[协作规则](01-collaboration.md)确认。
