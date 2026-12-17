# gitx

English | [简体中文](./README.zh-CN.md)

A focused desktop Git workbench — open, clone, or create a repository and get to work.

Built with Tauri 2 + Vue 3 + Rust. Default UI language is English; 简体中文 is available in Settings → Appearance.

## Why gitx

- Dockable Git tools, a grouped Commit tree, and side-by-side diffs with character highlights
- Light / dark / system themes; new Liquid Glass with refraction, highlights, hover and elastic press feedback; English + 简体中文
- Native desktop shell (Tauri) with a real Git engine, not a thin wrapper around a browser tab
- Inspired by IntelliJ IDEA’s Git tooling — aimed at day-to-day local workflow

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

Choose light, dark or system Liquid Glass in Settings → Appearance. Buttons, toolbars, tabs, menus and dialogs use locally adapted LiquidGlass-Vue rendering source, with no component package dependency. Code and long lists retain stable reading surfaces. System reduced motion suppresses spring movement, and CSS fallback handles unavailable graphics support. See [theme behavior](docs/site/en/guide/settings.md#liquid-glass).

## Screenshots

Liquid Glass · Light — Welcome:

![Welcome](./docs/screenshots/welcome.png)

Repository workspace in Dark mode — Commit, side-by-side Diff, and Git Log:

![Commit tree, character-level Diff, and Git Log in the Windows desktop app](./docs/site/public/screenshots/commit-diff-en.jpg)

Liquid Glass · Dark — Welcome:

![Welcome dark](./docs/screenshots/welcome-dark.png)

## License

[MIT](./LICENSE)

Liquid glass source attribution and third-party MIT notices: [integration notes](apps/desktop/src/components/glass/UPSTREAM.md).
