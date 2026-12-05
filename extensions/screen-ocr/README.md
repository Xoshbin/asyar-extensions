# Screen OCR

> Extract and copy text from any region of your screen.

`org.asyar.screen-ocr` is a Tier 2 Asyar extension (productivity · macOS, Windows, Linux).

## What it does

The extension provides **1 command**:

| Command                      | Mode         | What it does                                                                                             |
| ---------------------------- | ------------ | -------------------------------------------------------------------------------------------------------- |
| **Capture Text from Screen** | `background` | Select a screen region to run on-device OCR, redact detected secrets, copy to clipboard, and show a HUD. |

## Permissions

```json
"permissions": ["screen:capture"]
```

## Install

Install from the [Asyar Store](https://asyar.org/extensions).

## Develop

```bash
# from this directory
pnpm install
pnpm dev          # vite dev server
pnpm test:run     # vitest
pnpm build        # emits dist/worker.js + assets
pnpm link         # registers the dev path with the launcher
asyar publish     # builds, packages, GitHub release, store submission
```

## License

[MIT](../window-layouts/LICENSE) © Khoshbin
