# Homebrew for Asyar

Search, install, upgrade, and manage Homebrew formulae and casks directly from Asyar.

## Commands

- **Brew Search**: Search Homebrew formulae and casks, inspect details, and install packages.
- **Brew Installed**: Browse installed formulae and casks, pin/unpin formulae, or uninstall packages.
- **Brew Upgrades**: Review outdated packages and selectively upgrade or upgrade all unpinned packages.
- **Brew Upgrade All**: Background command that upgrades all outdated unpinned Homebrew packages with progress notifications.

## Preferences

- **Homebrew Binary Path**: Optional override for `brew` (auto-detects `/opt/homebrew/bin/brew` or `/usr/local/bin/brew`).

## Development

```bash
pnpm install
pnpm --filter com.chowie.asyar-brew typecheck
pnpm --filter com.chowie.asyar-brew test:run
pnpm --filter com.chowie.asyar-brew build
```

See [dev-trace.jsonl](./dev-trace.jsonl) for the development session trace.
