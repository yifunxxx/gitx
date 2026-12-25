# Contributing

Thanks for helping with gitx.

## Setup

You need Node ≥ 22.13, pnpm 10, Rust (`rust-toolchain.toml`), and system `git`.

```bash
pnpm install
pnpm tauri:dev
```

UI-only work can use `pnpm dev:web`.

## Checks

Before opening a pull request, run the same checks CI uses where you can:

```bash
pnpm typecheck
pnpm test
pnpm --filter @gitx/desktop build
cargo fmt --check
cargo test -p gitx --lib --locked
```

## Pull requests

- Branch from `master`.
- Keep the change scoped to one problem.
- Update tests when behavior changes.
- Do not commit `.env` files, tokens, private keys, or connection strings.
- User-facing docs live in `README.md`, `README.zh-CN.md`, and `docs/site/`.

## Issues

Use the bug and feature templates. Include the gitx version, OS, and steps to reproduce.

Security reports belong in [SECURITY.md](./SECURITY.md), not in a public issue.
