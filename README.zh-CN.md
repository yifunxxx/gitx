# gitx

[English](./README.md) | 简体中文

清晰、专注的桌面 Git 工作台 — 打开、克隆或创建仓库，立刻开始。

基于 Tauri 2 + Vue 3 + Rust。默认界面语言为 English；可在「设置 → 外观」切换简体中文。

## 优势

gitx 是开源的桌面 Git 工作台。打开仓库后，提交历史、分支和本地变更在同一窗口里处理。

- 打开仓库即进入提交图，左侧分支，右侧文件和详情
- 按目录分组的变更树，以及带字符高亮的双栏差异
- 冲突在三栏合并编辑器里按块处理
- 交互式 Rebase、Squash、Drop、Fixup，以及 Stash 与 Shelf
- 浅色、深色和跟随系统主题，自定义强调色，支持简体中文和 English

## 与知名桌面 Git 客户端比较

| 项目 | 打开仓库 | 冲突 | 搁置改动 | 整理历史 | 差异 |
| --- | --- | --- | --- | --- | --- |
| gitx | 提交图、分支和提交详情 | 内置三栏合并 | 多条 Stash，可查看文件并应用所选文件；另有 Shelf | 交互式 Rebase，以及 Squash、Drop、Fixup | 双栏或统一视图，字符高亮 |
| GitHub Desktop | 默认进入变更列表；历史为当前分支的提交列表；改文件用外部编辑器 | 在文本编辑器、命令行或其他工具中解决 | 同一时间一组贮藏，操作为全部贮藏 | 把当前分支变基到另一分支；历史中拖动重排或压缩提交 | 统一或分栏差异，可按行纳入提交 |
| Sourcetree | File Status 与 Log/History 是公开文档中的视图；打开后的默认布局未公开说明 | 冲突时启动外部合并工具 | 可写说明并应用 Stash；3.4.24 起可只贮藏所选或已暂存文件；点击贮藏可查看变更文件和差异 | 交互式变基可压缩、修改、改说明、删除和重排 | 点击提交可看文件差异；可按文件、块或行暂存或丢弃。双栏或统一布局未公开说明 |
| Fork | 官网展示提交列表、工作区变更和双栏差异；打开后的默认布局未公开说明 | 内置冲突解决器，可手动编辑；另有三栏布局 | 贮藏显示在提交列表中；可从文件上下文菜单只贮藏所选文件 | 交互式变基可 Pick、Edit、Reword、Squash、Fixup、Drop | 双栏差异；可按行暂存或取消暂存 |
| GitKraken | 打开仓库后为左侧面板、提交图和提交面板 | 内置合并工具，当前分支在左、目标在右、结果在下，可按行选择；结果区直接编辑需要付费许可 | 可贮藏全部或所选文件；可按文件应用；可应用、弹出或删除 | 交互式变基可 Pick、Reword、Squash、Drop | Hunk、Inline、Split；词级差异和语法高亮 |

| 项目 | Windows 发布包 |
| --- | --- |
| gitx 0.2.6 | `gitx_0.2.6_x64-setup.exe` 7,142,405 字节；`gitx_0.2.6_x64_en-US.msi` 9,515,008 字节 |
| GitHub Desktop 4.0.1 | `GitHubDesktopSetup-x64.exe` 289,211,168 字节；`GitHubDesktopSetup-x64.msi` 289,157,120 字节 |
| Sourcetree 3.4.33 | `SourceTreeSetup-3.4.33.exe` 25,372,840 字节 |
| Fork 2.23.0 | `Fork-2.23.0.exe` 76,277,944 字节 |
| GitKraken 12.8.0 | `GitKrakenSetup.exe` 394,077,616 字节 |

| 项目 | 窗口可见 | 就绪 | 内存（主进程私有字节） |
| --- | --- | --- | --- |
| gitx 0.2.6 | 0.065 秒 | 1.233 秒 | 7.2 MiB |
| GitHub Desktop 4.0.1 | 0.843 秒 | 0.955 秒 | 79.9 MiB |
| Sourcetree 3.4.33 | 2.761 秒 | 2.828 秒 | 124.8 MiB |
| Fork 2.25.0 | 2.051 秒 | 2.445 秒 | 112.9 MiB |
| GitKraken 12.8.0 | 6.418 秒 | 6.575 秒 | 278.8 MiB |

只计有主窗口的主进程私有字节，不含界面子进程。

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
