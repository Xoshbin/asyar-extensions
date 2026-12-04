# Asyar Extensions

First-party Tier 2 extensions for [Asyar](https://asyar.org).

## Structure

Each extension lives under `extensions/<name>/` and is managed as a `pnpm` workspace package.

## Development

```bash
pnpm install
pnpm build
pnpm test:run
pnpm typecheck
```

To link an extension into your local Asyar dev build:

```bash
cd extensions/<name>
pnpm exec asyar link --dev
```

To pack or publish an individual extension from its directory:

```bash
cd extensions/<name>
pnpm exec asyar pack
pnpm exec asyar publish
```
