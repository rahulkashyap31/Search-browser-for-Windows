# Search for Windows

A small, fast, quiet web browser for Windows inspired by [Office Commun's Search](https://github.com/driceroland/Search), built with Electron and Chromium (`WebContentsView`).

## Features

- **Minimalist interface**: Frameless window with collapsible left sidebar (`Ctrl+S`) or top tab strip (`Ctrl+Shift+S`), pinned tab tiles, and light/dark/system themes.
- **One command field**: Type a URL or search query (`Ctrl+L`) with instant bookmark & history suggestions. Supports Google, DuckDuckGo, Bing, Ecosia, Startpage, Kagi, Brave Search, Qwant, and custom `%s` search templates.
- **Spaces**: Separate workspaces with optional isolated cookies/sessions (`persist:search-space-<id>`) and subtle chrome colour washes.
- **Split View**: View two pages side by side (`Ctrl+Alt+N`) with a draggable divider.
- **Built-in Ad & Tracker Shield**: Network-level third-party tracker blocking, cosmetic ad-slot hiding, per-site pause, and custom filter rules.
- **Element Hider (Curtain)**: Pick and permanently hide annoying page banners or overlays (`Ctrl+Shift+H`), and manage hidden elements per site (`Ctrl+Shift+U`).
- **Reading Mode**: Clean distraction-free article view (`Ctrl+Shift+R`).
- **Floating Video (PiP)**: Pop active video out into an always-on-top Picture-in-Picture window (`Ctrl+Shift+P`).
- **Private Tabs, Bookmarks, History & Downloads**: Built-in panels (`Ctrl+Shift+N`, `Ctrl+Shift+O`, `Ctrl+H`, `Ctrl+J`) with crash-safe atomic JSON storage and per-tab crash recovery.

## Prerequisites

- **Windows 10 / 11 (x64)**
- **Node.js 20+** (includes `npm`)

## Build the `.exe` on Windows

Clone the repository and run:

```powershell
npm install
npm test
npm run dist
```

`npm run dist` creates both Windows executables inside `dist/`:
- `dist\Search-Setup-1.0.0-x64.exe` — Windows NSIS installer
- `dist\Search-Portable-1.0.0-x64.exe` — Standalone portable `.exe` (no installation required)
- `dist\win-unpacked\Search.exe` — Unpacked runnable folder

### Other Commands

- `npm start` — Run the browser directly in development mode
- `npm test` — Run unit and syntax tests
- `npm run pack` — Build unpacked `dist\win-unpacked\Search.exe` quickly without creating an installer
- `npm run icons` — Regenerate `build\icon.png` and `build\icon.ico` if missing (pass `-- --force` to overwrite)

## Automatic `.exe` Builds on GitHub

This repository includes a GitHub Actions workflow (`.github/workflows/build-windows.yml`) that runs on `windows-latest`:
1. On every push or pull request, it installs dependencies, runs `npm test`, builds the `.exe` files, and uploads them as downloadable workflow artifacts (`Search-Windows-exe`).
2. When you push a version tag (for example `v1.0.0`), it automatically creates a GitHub Release with both `.exe` files attached.

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+L` | Open Address / Command Bar |
| `Ctrl+K` | Switch Tab |
| `Ctrl+T` / `Ctrl+Shift+N` | New Tab / New Private Tab |
| `Ctrl+W` / `Ctrl+Shift+T` | Close Tab / Reopen Closed Tab |
| `Ctrl+S` / `Ctrl+Shift+S` | Toggle Sidebar / Switch Left vs Top Tabs |
| `Ctrl+Alt+N` | Split View |
| `Ctrl+Shift+R` | Reading Mode |
| `Ctrl+Shift+H` / `Ctrl+Shift+U` | Hide Element / Manage Hidden Elements |
| `Ctrl+Shift+P` | Floating Video (PiP) |
| `Ctrl+F` | Find in Page |
| `Ctrl+H` / `Ctrl+J` / `Ctrl+Shift+O` | History / Downloads / Bookmarks |
| `Ctrl+,` | Settings |

## License

MIT — see [LICENSE](LICENSE). Note from the upstream project: *"Search" and the app icon are Office Commun's; please rename a fork before distributing it under another name.*
