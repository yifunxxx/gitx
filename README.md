# gitx

English | [简体中文](./README.zh-CN.md)

A focused desktop Git workbench — open, clone, or create a repository and get to work.

Built with Tauri 2 + Vue 3 + Rust. Default UI language is English; 简体中文 is available in Settings → Appearance.

## Why gitx

- Dockable Git tools, a grouped Commit tree, and side-by-side diffs with character highlights
- Light, dark and system themes, custom accent colors, English and Simplified Chinese
- Native desktop shell (Tauri) with a real Git engine, not a thin wrapper around a browser tab
- Inspired by IntelliJ IDEA’s Git tooling — aimed at day-to-day local workflow

Compared with many Electron-based Git desktop apps, gitx uses the operating system’s WebView (WebView2 on Windows) instead of bundling Chromium. That keeps the Windows installer smaller: the v0.2.5 NSIS package is 7,182,767 bytes (about 7.2 MB) and the MSI is 9,555,968 bytes (about 9.6 MB). We have not run side-by-side startup-time or memory tests against GitHub Desktop, Fork, Sourcetree, or similar tools, so this section does not claim specific seconds or megabytes of RAM.

## Download

Windows installers (NSIS `.exe` / MSI): **[latest Release](https://github.com/yifunxxx/gitx/releases/latest)**.

## User guide

**[Read the English guide](https://yifunxxx.github.io/gitx/en/)** · **[简体中文使用手册](https://yifunxxx.github.io/gitx/)**

Step-by-step guides cover installation, commits, file management and search, branches, synchronization, history, conflicts, Stash/Shelf, worktrees, settings, and shortcuts. The searchable VitePress site includes native desktop screenshots and a language switch on each page.

To contribute documentation, see [maintenance and GitHub Pages deployment](./docs/site/en/guide/publishing.md). Preview locally with `pnpm docs:dev`; validate and build with `pnpm docs:build`.

## Get started

Requires Node ≥ 22.13, pnpm 10, Rust (see `rust-toolchain.toml`), and system `git`.

```bash
pnpm install
pnpm tauri:dev
```

UI-only (mock backend, no Rust window): `pnpm dev:web`

## Screenshots

Default repository layout in Dark mode — Commit history, branch list, and commit details:

![Commit history graph and branch list in the desktop app](./docs/site/public/screenshots/history-en.jpg)

## License

[MIT](./LICENSE)
