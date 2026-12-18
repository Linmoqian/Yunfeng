# 前端与界面

禁用依赖（`@ant-design/icons`、`tailwindcss`、`redux-saga`/`redux-observable`、`playwright`）、公共层反向依赖、非 `ThemeProvider` 改写全局主题、原生 `alert`/`confirm`/`prompt` 与 `dangerouslySetInnerHTML` 由 `pnpm check:quality` 自动拦截。

## 桌面视觉与交互原则

- **主舞台优先**：首屏直达核心对话与输入，不设无实质信息的中转页；辅助工作台与检查器默认收起、按需展开。正文采用居中可读列宽（约 760px）与无框流式排版，避免卡片套卡片与冗余描边。
- **壳层克制**：同一操作不跨顶栏与多栏重复堆叠；高频直达、低频进菜单或设置。功能控件统一使用语义明确的 Lucide 图标，不用吉祥物图片代替收起/关闭等按钮，不使用 emoji 作图标。
- **唯一设计令牌与主题源**：桌面样式使用 Ant Design Design Token + CSS Modules，颜色、圆角、阴影与动效取自 `@yunfeng/design-tokens`，禁止在组件写死浅/深色值。全局样式仅放重置、字体、主题和应用级规则；动效与胶囊优先复用 `@yunfeng/ui`（见[组件库规范](../../docs/development/2026-10-17-ui-library.md)），`components/common` 仅做兼容转发。
- **桌面原生感与可访问性**：禁用浏览器默认右键菜单改用自定义菜单；隐藏视觉滚动条但保留滚轮、触控板与键盘滚动；界面文字默认防误选，输入区与正文显式允许选取。过渡控制在 140–260ms 且尊重 `prefers-reduced-motion`，键盘焦点环清晰可见；悬浮状态胶囊不得遮挡顶栏与内容操作区。

## 子视图隔离、状态与模块边界

- **内嵌子视图隔离**：嵌入工作台标签的子视图（如任务栏、独立工具）跟随宿主主题，不得再叠加独立外侧栏或劫持全局快捷键。
- **模块与状态归属**：页面只做组装；局部状态用 `useState`/`useReducer`，跨页工作流用 Redux Toolkit（接入远程 HTTP API 后再评估 RTK Query）。Server 与 Rust 为权威数据源，前端不维护冲突副本。
- **复用与规模**：仅跨两处以上稳定复用时抽取公共组件；React 组件文件目标 ≤ 200 行，超过 250 行须拆分或在评审中说明原因。详见[前端规范](../../docs/development/frontend.md)。

## 验收要求

- 界面变更须在内置浏览器复核浅/深色双主题、常规与窄窗口布局及键盘可达性，并留存代表性截图。
