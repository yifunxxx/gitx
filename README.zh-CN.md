# gitx

[English](./README.md) | 简体中文

清晰、专注的桌面 Git 工作台 — 打开、克隆或创建仓库，立刻开始。

基于 Tauri 2 + Vue 3 + Rust。默认界面语言为 English；可在「设置 → 外观」切换简体中文。

## 优势

- 可移动的 Git 工具窗、按目录分组的提交树，以及带字符高亮的双栏差异
- 浅色、深色和跟随系统主题，自定义强调色，支持简体中文和英文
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

## 截图

深色主题 — 提交树、双栏差异和 Git 日志：

![Windows 原生应用中的提交树、字符差异与 Git 日志](./docs/site/public/screenshots/commit-diff-zh.jpg)

## 开源协议

[MIT](./LICENSE)
