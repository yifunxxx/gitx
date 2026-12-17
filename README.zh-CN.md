# gitx

[English](./README.md) | 简体中文

清晰、专注的桌面 Git 工作台 — 打开、克隆或创建仓库，立刻开始。

基于 Tauri 2 + Vue 3 + Rust。默认界面语言为 English；可在「设置 → 外观」切换简体中文。

## 优势

- 可移动的 Git 工具窗、按目录分组的提交树，以及带字符高亮的双栏差异
- 浅色 / 深色 / 跟随系统主题；新版液态玻璃支持折射、高光、悬浮和按压回弹，中英双语
- 原生桌面壳（Tauri）+ 真实 Git 引擎，不是浏览器页套壳
- 对标 IDEA 内置 Git 体验，面向日常本地工作流

## 下载

Windows 安装包（NSIS `.exe` / MSI）：**[最新 Release](https://github.com/yifunxxx/gitx/releases/latest)**。

## 使用文档

**[中文使用手册](https://yifunxxx.github.io/gitx/)** · **[English guide](https://yifunxxx.github.io/gitx/en/)**

包含安装与首次提交、文件管理、分支与同步、差异与冲突、历史整理、Stash/Shelf、Worktree、设置及快捷键。文档支持中英文切换、全文搜索和深浅色主题，并通过 GitHub Pages 自动发布。

本地预览：`pnpm docs:dev`；验证与构建：`pnpm docs:build`。维护方法见[文档发布指南](docs/site/guide/publishing.md)。

## 如何启动

需要 Node ≥ 22.13、pnpm 10、Rust（见 `rust-toolchain.toml`）和系统 `git`。

```bash
pnpm install
pnpm tauri:dev
```

仅 UI（mock 后端，无 Rust 窗口）：`pnpm dev:web`

液态玻璃可在「设置 → 外观」选择浅色、深色或跟随系统。按钮、工具栏、标签、菜单与对话框使用本地移植的 LiquidGlass-Vue 渲染源码，未安装其组件库；代码和长列表保留稳定的阅读底色。系统减少动效设置会抑制弹性运动，图形能力不足时使用 CSS 回退。详见[主题说明](docs/site/guide/settings.md#液态玻璃)。

## 截图

液态玻璃 · 浅色 — Welcome：

![Welcome](./docs/screenshots/welcome.png)

深色主题 — 提交树、双栏差异和 Git 日志：

![Windows 原生应用中的提交树、字符差异与 Git 日志](./docs/site/public/screenshots/commit-diff-zh.jpg)

液态玻璃 · 深色 — Welcome：

![Welcome dark](./docs/screenshots/welcome-dark.png)

## 开源协议

[MIT](./LICENSE)

液态玻璃源码来源与第三方 MIT 声明见[移植说明](apps/desktop/src/components/glass/UPSTREAM.md)。
