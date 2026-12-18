# Design System Master File — Yunfeng 桌面端

> **唯一令牌源**：颜色、圆角、阴影、字体与动效变量统一定义于 [packages/design-tokens/tokens.css](../../packages/design-tokens/tokens.css)，并由 `ThemeProvider` 同步到 Ant Design Token；本文件只同步语义规范，不另起独立色板。
> **基调**：浅白淡紫、安静克制、内容优先。

---

**Project:** Yunfeng
**类型:** 桌面 Agent 工作台（开发与科研编排）
**基调:** 极简、通透、衬线标题 + 无衬线正文
**模式支持:** Light（默认） / Dark（跟随系统或手动切换）

---

## 设计原则

1. **主舞台优先**：首屏直达核心对话与输入，辅助工作台默认收起、按需展开；正文采用居中可读列宽（约 760px）与无框流式回复，避免卡片套卡片。
2. **单一品牌强调色**：以云枫淡紫承载当前焦点、选中状态与主操作，大面积界面保持中性白/浅灰分层。
3. **状态语义清晰**：运行 = brand-primary，等待/中性 = text-secondary，告警/待审批 = semantic-warning / semantic-error，完成 = semantic-success；颜色配合文字或清晰图标，不单独承载信息。
4. **壳层克制**：同一入口不跨顶栏与多栏重复堆叠；功能按钮统一使用 Lucide 图标，不使用 emoji 或吉祥物替代操作按钮。
5. **克制动效**：140–260ms，easing `cubic-bezier(0.23, 1, 0.32, 1)`（`--yf-motion-ease`），仅表达状态变化；尊重 `prefers-reduced-motion`。

### 关键禁止项

- 禁止使用 Emoji 作为图标，统一使用 Lucide React。
- 禁止在组件样式中写死浅/深色十六进制色值，统一引用 `--yf-*` 变量。
- 禁止内嵌子视图改写全局主题属性（`ThemeProvider` 为唯一写入源）。
- 禁止隐藏键盘焦点环或牺牲正文对比度（≥ 4.5:1）。
- 禁止在生产路径使用浏览器原生 `alert`/`confirm`/`prompt`。

---

## Color Palette（同步自 `@yunfeng/design-tokens`）

| Role | Light | Dark | CSS Variable / Ant Token |
| --- | --- | --- | --- |
| Brand Primary（云枫淡紫） | `#8665A6` | `#C3A6E0` | `--yf-brand-primary`, `colorPrimary` |
| Brand Hover | `#765594` | `#D2BCE9` | `--yf-brand-hover`, `colorPrimaryHover` |
| Canvas（主画布） | `#FFFFFF` | `#000000` | `--yf-bg-canvas`, `colorBgLayout` |
| Secondary（壳层底色） | `#F5F5F7` | `#1C1C1E` | `--yf-bg-secondary` |
| Surface（侧栏与卡片） | `#FAFAFC` | `#2C2C2E` | `--yf-bg-surface`, `colorBgContainer` |
| Elevated（浮层与输入区） | `#FFFFFF` | `#333336` | `--yf-bg-elevated`, `colorBgElevated` |
| Text Primary | `#1D1D1F` | `#F5F5F7` | `--yf-text-primary`, `colorTextBase` |
| Text Secondary | `#6E6E73` | `#98989D` | `--yf-text-secondary`, `colorTextSecondary` |
| Text Tertiary | `#86868B` | `#636366` | `--yf-text-tertiary` |
| Border Divider | `#F0F0F0` | `#2C2C2E` | `--yf-border-divider`, `colorBorderSecondary` |
| Border Default | `#D2D2D7` | `#3A3A3C` | `--yf-border-default`, `colorBorder` |
| Success | `#34C759` | `#30D158` | `--yf-semantic-success`, `colorSuccess` |
| Warning | `#FF9500` | `#FF9F0A` | `--yf-semantic-warning`, `colorWarning` |
| Error | `#FF3B30` | `#FF453A` | `--yf-semantic-error`, `colorError` |

---

## Typography

| 用途 | Font | 说明 |
| --- | --- | --- |
| Display / 标题 | `Songti SC`, `Noto Serif CJK SC`, `Source Han Serif SC`, serif | 品牌标题与欢迎主标题 |
| Body / 正文 | `Inter`, `-apple-system`, `PingFang SC`, `Noto Sans CJK SC`, sans-serif | 正文、导航与控件 |
| Mono / 代码与状态 | `SFMono-Regular`, `Cascadia Code`, `JetBrains Mono`, monospace | 代码块、路径、计数与技术状态 |

---

## 布局与验收清单

- **桌面默认态**：无边框顶部标题栏（品牌 + 标签 + 面板切换 + 窗口控制）+ 左侧工作区导航（248px，可吸附至 64px 图标栏）+ 中央对话主画布；右侧工作台（320px）默认收起，按需一键展开。
- **验收**：核查浅/深色主题对比度、常规与窄窗口防遮挡、键盘焦点与导航、`prefers-reduced-motion` 降级，以及内嵌子视图不串色、不重叠。
