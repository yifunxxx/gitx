# gitx

English | [简体中文](./README.zh-CN.md)

An IDEA-style Git workbench for people who do not want to open JetBrains.

Open, clone, or create a repository and work with history, branches, and local changes in one window. Built with Tauri 2 + Vue 3 + Rust. Default UI language is English; 简体中文 is available in Settings → Appearance.

## Why gitx

gitx is an open-source desktop Git workbench with an IntelliJ IDEA–style layout: commit graph, branches, changelists, and diffs stay in the same window.

- Commit graph, branch list, and commit details as soon as the repository opens
- Changelists for grouping local changes, plus Shelf and Stash
- Find Action (`Ctrl+Shift+A` / `Cmd+Shift+A`) and a built-in terminal
- Grouped change tree and side-by-side diffs with character highlights
- Three-pane merge editor for conflicts
- Interactive rebase, squash, drop, and fixup
- Light, dark, and system themes, custom accent colors, English and Simplified Chinese

## Compared with well-known desktop Git clients

| Project | Open a repository | Conflicts | Shelve work | Rewrite history | Diffs |
| --- | --- | --- | --- | --- | --- |
| gitx | Commit graph, branches, and commit details | Built-in three-pane merge | Multiple stashes; inspect files and apply selected ones; Shelf for named tasks | Interactive rebase, squash, drop, and fixup | Side-by-side or unified, with character highlights |
| GitHub Desktop | Opens on Changes; History lists the current branch; edit files in an external editor | Resolve in a text editor, the command line, or another tool | One stash at a time; stash all changes | Rebase the current branch onto another; drag to reorder or squash | Unified or split diffs; include changes by line |
| Sourcetree | File Status and Log/History are documented views; the layout shown on open is not publicly documented | Launch an external merge tool for conflicts | Stash with a description and apply it; from 3.4.24, stash only selected or staged files; clicking a stash shows changed files and diffs | Interactive rebase can squash, edit, reword, delete, and reorder | Selecting a commit can show a file diff; stage or discard by file, hunk, or line. Side-by-side or unified layout is not publicly documented |
| Fork | The site shows the commit list, working-directory changes, and side-by-side diff; the layout shown on open is not publicly documented | Built-in conflict resolver with manual editing; an alternate three-column layout | Stashes appear in the commit list; a file context menu can stash selected files | Interactive rebase supports Pick, Edit, Reword, Squash, Fixup, and Drop | Side-by-side diff; stage or unstage line by line |
| GitKraken | With a repository open: Left Panel, Commit Graph, and Commit Panel | Built-in merge tool with the current branch on the left, the target on the right, and the result below; lines can be selected; editing the result requires a paid license | Stash all changes or selected files; apply one file; apply, pop, or delete | Interactive rebase supports Pick, Reword, Squash, and Drop | Hunk, Inline, and Split; word diffing and syntax highlighting |

| Project | Windows package |
| --- | --- |
| gitx 0.2.6 | `gitx_0.2.6_x64-setup.exe` 7,142,405 bytes; `gitx_0.2.6_x64_en-US.msi` 9,515,008 bytes |
| GitHub Desktop 4.0.1 | `GitHubDesktopSetup-x64.exe` 289,211,168 bytes; `GitHubDesktopSetup-x64.msi` 289,157,120 bytes |
| Sourcetree 3.4.33 | `SourceTreeSetup-3.4.33.exe` 25,372,840 bytes |
| Fork 2.23.0 | `Fork-2.23.0.exe` 76,277,944 bytes |
| GitKraken 12.8.0 | `GitKrakenSetup.exe` 394,077,616 bytes |

This repository does not publish a startup-time or memory comparison with other clients. Those numbers need a checked-in measurement script, machine description, sample size, and repeat count; a table without that method is not kept here.

## Download

Latest packages: **[GitHub Releases](https://github.com/yifunxxx/gitx/releases/latest)**.

- **Windows:** NSIS `.exe` (`*-setup.exe`) or MSI
- **macOS:** `.dmg` and `.app.zip` for Apple Silicon (`aarch64`) and Intel (`x64`). Current packages are ad-hoc signed and not notarized.
- **Linux (x86_64):** `.deb`, `.rpm`, and `.AppImage`

See [CHANGELOG.md](./CHANGELOG.md) for published versions.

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
