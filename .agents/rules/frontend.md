# 前端与界面

## 技术栈与复用

- 桌面端使用 React、TypeScript 和 Vite。按需选用成熟依赖，动画用 Motion，路由用 React Router，图标用 Lucide React，UI 组件用 Ant Design。
- 桌面样式使用 Ant Design Design Token + CSS Modules，不引入 Ant Design Icons 或 Tailwind CSS。全局样式只放重置、字体、主题和应用级规则。移动端保留[现有样式栈](mobile.md)。
- 动画、胶囊和交互优先复用 `@yunfeng/ui`，三端设计变量取自 `@yunfeng/design-tokens`。桌面 `components/common` 仅保留兼容转发。参考[云枫 UI 使用规范](../../docs/development/2026-10-17-ui-library.md)和开发环境 `/dev/ui`。
- 操作区遵循[工具栏与图标](ui-toolbar.md)。禁用浏览器默认右键菜单，提供自定义菜单。隐藏视觉滚动条，保留滚轮、触控板和键盘滚动。

## 模块与状态

- 页面只负责组装，按职责分离 UI、业务逻辑、异步调用和状态管理。仅当两个以上功能稳定复用时才提取共用组件，通用层不得反向依赖 feature。
- 局部状态优先用 `useState` 或 `useReducer`。跨页面、跨组件的工作流状态使用 Redux Toolkit。禁止传统手写 Redux、Redux Saga 和 Redux Observable。接入远程 HTTP API 后再评估 RTK Query。
- Server 持有任务与业务状态，已有 Rust 原生能力以对应后端返回值为准。前端避免维护与权威数据冲突的副本。
- 组件文件目标不超过 200 行，超过 250 行须拆分或说明原因，原则上禁止超过 400 行，生成文件、静态数据和类型声明除外。单个组件或函数目标不超过 100 行。配置 ESLint 时将 `max-lines` 与 `max-lines-per-function` 设为 warning。

详见[前端模块化规范](../../docs/development/frontend.md)。
