# Asyar Extensions

Monorepo for first-party, default bundled, theme, and community extensions for [Asyar](https://asyar.org).

This repository works like `raycast/extensions`: **you can contribute by modifying an existing extension or adding a new one under `extensions/` via Pull Request** — no standalone repository required.

## What's Inside

- **Default bundled extensions** (shipped with Asyar): `clipboard-history`, `create-extension`, `notes`, `portals`, `raycast-import`, `screen-ocr`, `scripts`, `snippets`, `url-opener`, `usage-stats`, `window-layouts`
- **First-party & community store extensions**: `ai-usage`, `browser`, `coffee`, `color-picker`, `emoji`, `google-translate`, `kill-process`, `memory`, `pomodoro`, `sdk-playground`, `speedtest`, `tauri-docs`, `worldcup`
- **Theme extensions** (pure declarative `theme.json`, no build step): `catppuccin`, `tokyo-night`

For the launcher app, SDK source, and full developer documentation (manifest schema, SDK APIs, permissions, CLI, debugging), see the main [`Xoshbin/asyar`](https://github.com/Xoshbin/asyar) repository and its [`docs/`](https://github.com/Xoshbin/asyar/tree/main/docs).

## Quick Start for Contributors

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the full guide (adding new extensions, editing existing ones, themes, localization, and releases).

1. Fork this repository and clone your fork.
2. Install dependencies at the repo root:
   ```bash
   pnpm install
   ```
3. Add a new folder or edit an existing one under `extensions/<name>/`.
4. Link it into your local Asyar dev build to test:
   ```bash
   cd extensions/<name>
   pnpm exec asyar link --dev
   ```
5. Verify formatting, types, tests, and build. Note that `--filter` takes the `name` field in `package.json` (reverse-DNS, e.g. `org.asyar.coffee`), not the folder name:
   ```bash
   pnpm format:check
   pnpm --filter <package-name> typecheck
   pnpm --filter <package-name> test:run
   pnpm --filter <package-name> build
   ```
6. Open a Pull Request against `main`.

## Workspace Commands

```bash
pnpm build         # Build all extensions
pnpm test:run      # Run tests for all extensions
pnpm typecheck     # Typecheck all extensions
pnpm format        # Format all files with Prettier
pnpm format:check  # Check formatting
```
