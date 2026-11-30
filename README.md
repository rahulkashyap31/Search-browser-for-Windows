# Search for Windows

A small, fast, quiet web browser for **Windows 10 / 11 (x64)** inspired by [Office Commun's Search](https://github.com/driceroland/Search), built with **Electron** and Chromium (`WebContentsView`).

---

## Features

- **Minimalist Frameless Chrome** — Collapsible left sidebar (`Ctrl+S`) or horizontal top tab strip (`Ctrl+Shift+S`), compact pinned-tab tiles, optional card frame, and Light / Dark / System themes.
- **One Command Field (`Ctrl+L`)** — Type a URL, `localhost` port, local file path, `search://` route, or search query with instant bookmark and history suggestions. Supports Google, DuckDuckGo, Bing, Ecosia, Startpage, Kagi, Brave Search, Qwant, and custom `%s` templates.
- **Tab Switcher (`Ctrl+K`)** — Fuzzy-search open and pinned tabs from the keyboard.
- **Spaces** — Organize tabs into workspaces with subtle colour washes and optional isolated cookie/session partitions.
- **Split View (`Ctrl+Alt+N`)** — View two pages side by side with a draggable divider.
- **Built-in Ad & Tracker Shield** — Network-level third-party tracker blocking (`webRequest.onBeforeRequest`), cosmetic ad-slot hiding, per-site pause toggle, and custom filter rules.
- **Element Hider / Curtain (`Ctrl+Shift+H`, `Ctrl+Shift+U`)** — Point-and-click to hide cookie banners, popups, or sidebars permanently per host.
- **Reading Mode (`Ctrl+Shift+R`)** — Extracts the main prose into a clean, distraction-free serif layout with Light / Dark / Follow-Window styling.
- **Floating Video (`Ctrl+Shift+P`)** — Pops the active page video into an always-on-top Picture-in-Picture window.
- **Private Tabs, Bookmarks, History & Downloads** — Dedicated searchable panels (`Ctrl+Shift+N`, `Ctrl+Shift+O`, `Ctrl+H`, `Ctrl+J`) and Find in Page (`Ctrl+F`).
- **Crash-Resilient Design** — Lazy tab restoration, atomic temp-file JSON persistence, process-level exception guards, and per-tab `render-process-gone` recovery with one-click reload.

---

## Requirements

- **OS:** Windows 10 or Windows 11 (64-bit)
- **Runtime (to build from source):** [Node.js 20+](https://nodejs.org/) (includes `npm`)

---

## Build the `.exe` Locally

```powershell
git clone https://github.com/<your-username>/<your-repo>.git
cd <your-repo>
npm install
npm test
npm run dist
```

After `npm run dist` finishes, your executables are written to `dist\`:

| Output | Description |
|---|---|
| `dist\Search-Setup-1.0.0-x64.exe` | Windows NSIS installer (Desktop & Start Menu shortcuts) |
| `dist\Search-Portable-1.0.0-x64.exe` | Standalone portable `.exe` (no installation needed) |
| `dist\win-unpacked\Search.exe` | Unpacked application directory |

### Development & Utility Scripts

| Command | Purpose |
|---|---|
| `npm start` | Launch Search in development mode |
| `npm test` | Run unit tests and syntax checks (`node --test tests/unit.test.js`) |
| `npm run pack` | Build unpacked `dist\win-unpacked\Search.exe` without packaging an installer |
| `npm run dist` | Build both the NSIS installer `.exe` and portable `.exe` |
| `npm run icons` | Generate `build\icon.png` and `build\icon.ico` if missing (`-- --force` to overwrite) |

---

## Automatic `.exe` Builds with GitHub Actions

This repository includes [`.github/workflows/build-windows.yml`](.github/workflows/build-windows.yml) running on `windows-latest`:

- **Every push / pull request** to `main` or `master` installs dependencies, runs `npm test`, builds both `.exe` files, and uploads them as downloadable workflow artifacts (`Search-Windows-exe`) in the **Actions** tab.
- **Pushing a version tag** (e.g. `git tag v1.0.0 && git push origin v1.0.0`) automatically publishes a **GitHub Release** with `Search-Setup-*.exe` and `Search-Portable-*.exe` attached.

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+L` | Open Address / Command Bar |
| `Ctrl+K` | Open Tab Switcher |
| `Ctrl+T` / `Ctrl+Shift+N` | New Tab / New Private Tab |
| `Ctrl+W` / `Ctrl+Shift+T` | Close Tab / Reopen Closed Tab |
| `Ctrl+D` | Duplicate Current Tab |
| `Ctrl+1`–`Ctrl+9` / `Ctrl+Tab` | Jump to Tab / Next Tab |
| `Ctrl+Alt+1`–`Ctrl+Alt+9` | Switch Space |
| `Ctrl+S` / `Ctrl+Shift+S` | Toggle Sidebar / Switch Left vs Top Tabs |
| `Ctrl+Alt+N` | Split Current Page |
| `Ctrl+Shift+R` | Toggle Reading Mode |
| `Ctrl+Shift+H` / `Ctrl+Shift+U` | Hide Element / Manage Hidden Elements |
| `Ctrl+Shift+P` | Floating Video (PiP) |
| `Ctrl+F` | Find in Page |
| `Ctrl+R` / `F5` | Reload Page |
| `Ctrl+[` / `Ctrl+]` | Back / Forward |
| `Ctrl++` / `Ctrl+-` / `Ctrl+0` | Zoom In / Out / Reset |
| `Ctrl+Shift+B` / `Ctrl+Shift+O` | Bookmark Page / Open Bookmarks |
| `Ctrl+H` or `Ctrl+Y` | Open History |
| `Ctrl+J` | Open Downloads |
| `Ctrl+,` | Open Settings |
| `F12` | Open Page DevTools |
| `Esc` | Close Modal / Find Bar / Element Picker |

---

## Project Structure

```text
.
├── .github/workflows/
│   └── build-windows.yml      # Automated Windows .exe CI & Release workflow
├── build/
│   ├── icon.ico               # Multi-resolution Windows app icon
│   └── icon.png               # 256x256 PNG icon
├── scripts/
│   └── make-icon.js           # Pure-Node PNG/ICO icon generator
├── src/
│   ├── main/
│   │   ├── main.js            # Electron entry point, crash guards, single-instance lock, IPC
│   │   ├── window-manager.js  # BrowserWindow + WebContentsView tabs, Split View, Spaces, shortcuts
│   │   ├── engine.js          # Search engines & URL normalization
│   │   ├── shield.js          # Network ad/tracker blocker & cosmetic CSS injection
│   │   ├── store.js           # Atomic JSON persistence in %APPDATA%
│   │   └── preload-page.js    # Page preload: Curtain picker, Reading Mode, PiP
│   └── renderer/
│       ├── preload-ui.js      # Context-isolated UI IPC bridge
│       ├── index.html         # Frameless browser chrome & modals
│       ├── styles.css         # Light/Dark/Space palette & layout styles
│       └── app.js             # UI state rendering & controls
├── tests/
│   └── unit.test.js           # Unit & syntax verification suite
├── .gitignore
├── LICENSE
├── package.json
└── README.md
```

---

## Data Storage & Privacy

All browser data is stored locally in `%APPDATA%\search-browser-windows\` (`prefs.json`, `spaces.json`, `session.json`, `bookmarks.json`, `history.json`, `downloads.json`, `curtain.json`, `shield-paused.json`). Private tabs use isolated in-memory partitions and are never written to `session.json` or `history.json`.

---

## License

MIT — see [LICENSE](LICENSE).

Per the upstream project notice: *"Search" and the app icon are Office Commun's; please rename a fork before distributing it under another name.*
