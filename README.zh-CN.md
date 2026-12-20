# gitx

[English](./README.md) | 简体中文

清晰、专注的桌面 Git 工作台 — 打开、克隆或创建仓库，立刻开始。

基于 Tauri 2 + Vue 3 + Rust。默认界面语言为 English；可在「设置 → 外观」切换简体中文。

## 优势

- 可移动的 Git 工具窗、按目录分组的提交树，以及带字符高亮的双栏差异
- 浅色、深色和跟随系统主题，自定义强调色，支持简体中文和英文
- 原生桌面壳（Tauri）+ 真实 Git 引擎，不是浏览器页套壳
- 对标 IDEA 内置 Git 体验，面向日常本地工作流

相对不少基于 Electron 的 Git 桌面客户端，gitx 使用操作系统自带的 WebView（Windows 上为 WebView2），不必把 Chromium 打进安装包。因此 Windows 安装包更小：v0.2.5 的 NSIS 安装包为 7,182,767 字节（约 7.2 MB），MSI 为 9,555,968 字节（约 9.6 MB）。目前没有和 GitHub Desktop、Fork、Sourcetree 等做同机启动耗时或内存对照，这里不写具体秒数或内存占用。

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

深色主题下的默认仓库布局 — 提交历史、分支列表和提交详情：

![桌面应用中的提交历史图与分支列表](./docs/site/public/screenshots/history-zh.jpg)

## 开源协议

[MIT](./LICENSE)
