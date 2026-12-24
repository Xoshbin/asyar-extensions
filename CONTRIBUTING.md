# Contributing to Asyar Extensions

Thanks for contributing to [Asyar](https://asyar.org)! This repository is a `pnpm` monorepo (similar to `raycast/extensions`) holding Asyar's first-party, default bundled, theme, and community extensions.

Contributors fork this repo, add or edit extensions under `extensions/<name>/`, and open a Pull Request against `main`. You do **not** need to host a separate repository for your extension unless you want to.

> Looking to change the core desktop launcher, Rust backend, or `asyar-sdk`? Those live in [`Xoshbin/asyar`](https://github.com/Xoshbin/asyar).

## Directory Structure

Each extension lives in its own folder under `extensions/`:

```text
extensions/
├── my-extension/        # Code extension (type: "extension")
│   ├── assets/          # Icons (PNG preferred for the Store) and screenshots
│   ├── src/             # Extension source & tests
│   ├── manifest.json    # Extension metadata, commands, permissions
│   ├── package.json     # Scripts: build, test:run, typecheck
│   ├── README.md        # Store page documentation
│   ├── tsconfig.json
│   └── vite.config.ts   # Uses defineExtensionConfig from asyar-sdk/vite
└── my-theme/            # Theme extension (type: "theme")
    ├── assets/          # Theme icon / preview images
    ├── manifest.json    # Metadata with "type": "theme"
    ├── theme.json       # Declarative color tokens (no JS, no build step)
    └── README.md        # Store page documentation
```

- Use a short, descriptive lowercase folder name (e.g. `my-extension`, not `org.asyar.my-extension`).
- Set a unique reverse-DNS `id` in `manifest.json` (e.g. `com.github.yourname.my-extension`).
- For code extensions, set `package.json`'s `name` to match `manifest.json`'s `id`. Commands like `pnpm --filter <package-name>` use that `name` field (e.g. `org.asyar.coffee`), **not** the folder name (`coffee`).

## Modifying an Existing Extension

1. Fork and clone this repository, then run `pnpm install` at the repo root.
2. Make your changes under `extensions/<name>/`.
3. Test locally using `asyar link --dev` inside `extensions/<name>/` (see [Local Development](#local-development)).
4. **Do not worry about publishing or tagging** — maintainers handle tagging (`<id>@v<version>`) and Store releases after merge. If your PR includes a user-facing change, mention it clearly in your PR summary (and bump `version` in both `manifest.json` and `package.json` if appropriate, or leave versioning to maintainers).
5. Run the checks for that extension before opening your PR.

## Adding a New Extension

1. Copy a similar existing extension under `extensions/` as a starting point (for example `sdk-playground` for SDK patterns, or `catppuccin` for themes) into `extensions/<name>/`, or scaffold one with Asyar's **Create Extension** tool and move the folder into `extensions/<name>/`.
2. Update `manifest.json`, `package.json`, and `README.md` with your unique reverse-DNS `id`, description, icon, and permissions.
3. Import SDK APIs from subpath entry points (`asyar-sdk/contracts`, `asyar-sdk/view`, `asyar-sdk/worker`, `asyar-sdk/i18n`, `asyar-sdk/vite`). Avoid bare `asyar-sdk` imports.
4. Note that extensions in this repo depend on the published `asyar-sdk` npm package (not a local workspace link to `Asyar-Project`), so keep your `package.json` referencing the published version used by sibling extensions.
5. Add unit tests for non-trivial logic under `src/`.
6. Run the validation checks below and open a PR against `main`.

## Local Development

```bash
# 1. Install workspace dependencies from the repo root
pnpm install

# 2. Link your extension into Asyar (dev build; omit --dev for production build)
cd extensions/my-extension
pnpm exec asyar link --dev

# 3. Run in watch mode while developing
pnpm dev
```

When you are done testing a linked extension, you can remove the link with `pnpm exec asyar unlink --dev`.

For theme extensions (which have no `package.json` or build step), validate and link using `asyar` from the repo or global install, or pack a `.asyar` archive to install via **Settings → Extensions → Install from File...**.

## Before Opening a Pull Request

Run these checks for your changed extension (remember `<package-name>` is `package.json`'s `name`, e.g. `org.asyar.coffee`):

```bash
pnpm format
pnpm --filter <package-name> typecheck
pnpm --filter <package-name> test:run
pnpm --filter <package-name> build
```

You can also validate the manifest and preview the packaged `.asyar` bundle locally:

```bash
cd extensions/my-extension
pnpm exec asyar validate
pnpm exec asyar pack
```

_(Remember to remove any generated `.asyar` file or keep it untracked before committing.)_

## CI, Review & Release

- On Pull Requests, CI runs `format:check`, and runs `typecheck`, `test:run`, and `build` only for extensions changed relative to `main` (`pnpm --filter ...[origin/main]`).
- Maintainers review PRs for manifest correctness, minimal permissions, tests, and code quality before merging to `main`.
- Releases from this monorepo are tagged per extension as `<id>@v<version>` (for example `org.asyar.coffee@v1.4.2`) and published to the Asyar Store by maintainers.

## Developer Documentation

Full platform documentation lives in [`Xoshbin/asyar/docs`](https://github.com/Xoshbin/asyar/tree/main/docs):

- **[Manifest Reference](https://github.com/Xoshbin/asyar/blob/main/docs/reference/manifest.md)** — Metadata, commands, preferences, schedules, and triggers.
- **[Permissions](https://github.com/Xoshbin/asyar/blob/main/docs/reference/permissions.md)** — Available permissions and security rules.
- **[SDK Reference](https://github.com/Xoshbin/asyar/tree/main/docs/reference/sdk)** — Service APIs for views and workers.
- **[Extension Build Config](https://github.com/Xoshbin/asyar/blob/main/docs/how-to/extension-build-config.md)** — `defineExtensionConfig` and headless worker rules.
- **[CLI Reference](https://github.com/Xoshbin/asyar/blob/main/docs/reference/cli.md)** — `validate`, `link`, `pack`, `publish`, and more.
- **[Debugging Guide](https://github.com/Xoshbin/asyar/blob/main/docs/how-to/debugging.md)** — Logs, DevTools, and IPC inspection.

## Localization & Translations

Extensions that support multiple languages store their translation catalogs under `extensions/<name>/src/locales/<lang>.json` and register them in `extensions/<name>/src/i18n.ts` via `createTranslator` from `asyar-sdk/i18n`.

When adding a new language to Asyar (or updating translations for the default bundled extensions — `clipboard-history`, `create-extension`, `notes`, `portals`, `raycast-import`, `screen-ocr`, `scripts`, `snippets`, `url-opener`, `usage-stats`, and `window-layouts`):

1. Copy `extensions/<name>/src/locales/en.json` to `extensions/<name>/src/locales/<lang>.json` (keeping the exact key structure and `{placeholder}` names) and translate all leaf strings.
2. Import and register the new catalog in `extensions/<name>/src/i18n.ts`.
3. Run `pnpm format`, `pnpm test:run`, and `pnpm typecheck` from the repo root before opening your PR.

Host launcher and native Rust strings live in the main [`asyar`](https://github.com/Xoshbin/asyar) repository — see [How to Add and Maintain Translations](https://github.com/Xoshbin/asyar/blob/main/docs/how-to/add-translations.md) for the host-side steps.
