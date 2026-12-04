# Asyar Extensions

Community and first-party extensions for [Asyar](https://asyar.org).

## Contributing

Anyone can add or update extensions in this repository via a Pull Request — see [CONTRIBUTING.md](./CONTRIBUTING.md) for the full guide.

1. Fork this repository and clone your fork.
2. Install dependencies at the repo root:
   ```bash
   pnpm install
   ```
3. Add or edit an extension under `extensions/<name>/`.
4. Link it into your local Asyar dev build to test:
   ```bash
   cd extensions/<name>
   pnpm exec asyar link --dev
   ```
5. Verify formatting, types, tests, and build:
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
