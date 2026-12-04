# Window Layouts

> Create and apply multi-app window layouts with a visual grid editor, percentage sizing, and multi-monitor support.

`org.asyar.window-layouts` is a Tier 2 Asyar extension (productivity · macOS, Windows, Linux X11).

## What it does

The extension provides **1 command** (plus dynamic commands for each saved layout):

| Command                            | Mode         | What it does                                                                                                                           |
| ---------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Create & Manage Window Layouts** | `view`       | Visual editor for multi-app, multi-monitor window layouts. Capture open windows, drag/resize slots by percentage, and save workspaces. |
| **\<Saved Layout\>** _(dynamic)_   | `background` | Apply a saved multi-app layout silently from root search, alias, or global hotkey.                                                     |

### Platform notes

- **macOS**: Requires **Accessibility** permission in **System Settings → Privacy & Security → Accessibility**.
- **Windows**: Supported via native window bounds (`HWND`).
- **Linux**: Supported on **X11** (`xdotool` required). **Wayland** is not supported.

## Permissions

```json
"permissions": [
  "window:manage",
  "application:read",
  "storage:read",
  "storage:write"
]
```

## Install

Install from the [Asyar Store](https://asyar.org/extensions).

## Develop

```bash
# from this directory
pnpm install
pnpm dev          # vite dev server
pnpm test:run     # vitest
pnpm build        # emits dist/{worker,view}.js + assets
pnpm link         # registers the dev path with the launcher
asyar publish     # builds, packages, GitHub release, store submission
```

## License

[MIT](./LICENSE) © Khoshbin
