# Build from Source

This guide covers local development and packaging for Windows, Linux, and macOS.

## Prerequisites

- **[Node.js](https://nodejs.org/) 22.x** and **npm**
- **[Git](https://git-scm.com/)**
- For Windows builds: **Developer Mode enabled** (or an Administrator shell) so `electron-builder` can create symlinks during packaging. The `preflight:win-symlink` script will tell you if this is not set up.
- For macOS release builds: run the release packaging steps on macOS.

## Get the code

```bash
git clone https://github.com/seckinaktunc/cosmo-downloader.git
cd cosmo-downloader
npm ci
npm run download:binaries:current
```

`download:binaries:current` fetches `yt-dlp`, `Deno`, `ffmpeg`, and `ffprobe` for your current platform into `resources/bin/<platform-arch>/`. Run it at least once before `dev` or any build. Use `npm run download:binaries` to fetch binaries for all supported platforms when you need a CI-style workspace.

### Bundled tool versions

The downloader currently uses yt-dlp **2026.10.26**, Deno **2.9.8**, and FFmpeg / ffprobe **9.1** on Windows and macOS. Linux uses the maintained **9.0 release branch** from FFmpeg-Builds, replacing the old John Van Sickle 7.0.2 builds. Linux binaries require **glibc 2.28+ and kernel 4.18+**. Release packaging currently targets Windows x64, Linux x64, and macOS x64 / ARM64; the downloader also has Windows ARM64 and Linux ARM64 manifests. Windows ARM64 uses x64 yt-dlp / FFmpeg under emulation and native Deno.

Downloads are cached by source URL in `resources/bin/<platform-arch>/.downloads.json`. Changing a pinned version or provider refreshes the affected binaries automatically. Existing files without cache metadata are downloaded again once. Use `--force` to refresh a rolling upstream build, repair a cached binary, or restore provider notices:

```bash
npm run download:binaries:current -- --force
node scripts/download-binaries.mjs --platform linux-x64 --force
```

Windows and macOS FFmpeg URLs are versioned. The Linux provider's `latest` URLs track builds of the 9.0 release branch, so retain the actual downloaded version/configuration when preparing a release. The [third-party notices](../THIRD_PARTY_NOTICES.md) list providers, license texts, and corresponding-source requirements. Binary archive notices are preserved beside the tools, and shared license texts are included in packaged apps.

The npm dependencies use the latest versions within the existing declared compatibility ranges as of 2026-11-23. Major-version migrations (including Electron, Vite, TypeScript, and ESLint) are separate work. Use `npm ci` to reproduce the checked-in lockfile.

## Run in dev

```bash
npm run dev
```

Starts the app with hot reload for the renderer.

### V2 interface development

```bash
npm run dev:v2
```

Opens a separate development app with the V2 interface and hot reload. Build
the new UI under `src/renderer/src/components/v2/`, starting with `App.tsx`. Its
entry point is `src/renderer/src/v2/main.tsx`, its stylesheet is
`src/renderer/src/v2/globals.css`, and its HTML entry is `src/renderer/v2.html`.

V2 uses the existing main process, preload API (`window.cosmo`), and Zustand stores
under `src/renderer/src/stores/`. The `useAppServices` hook initializes settings,
history, queue, search, updates, and event subscriptions.

In the full V2 window, pick YouTube, YouTube Music, or SoundCloud from the logo
in the URL bar. You can also type `@yt `, `@music `, or `@sc ` before a query.
Search runs after a 600 ms pause once you enter three characters. Press Enter
to search immediately, including shorter queries. Use the arrow keys and Enter
to select a result, or Escape to close the list. Selecting an online result opens
its preview. Queue and History results open the saved item and its export settings.
The **Include** checkboxes control those two groups independently.

Links from any supported site work regardless of the search platform. Compact
mode accepts links only. Expand the window to return to your search.

The left sidebar opens on **History** the first time you use V2. Switch between
**History** and **Queue** using the tabs at the top of the sidebar. V2 remembers
the last tab you used.

Click the bottom-bar thumbnail to open the media overview in the sidebar.
It follows the media shown in the bottom bar. Click the thumbnail again, use
the **×** button, or press Escape to return to the list.

**Ambient light** uses the bottom-bar thumbnail to tint the background in the
full window. It's on by default and hidden in compact mode. You can turn it
off under **Preferences → General**.

In **Queue**, drag a pending download by its grip to change the order. With
the grip focused, press Space, use the arrow keys, then press Space to drop
or Escape to cancel. Ctrl-click or Command-click rows to move or delete a group.

Open the arrow beside **Export Settings** to browse Video, Audio, and Custom
presets. Under **Custom**, choose **Save as new preset** to name the current
settings. Hover over a custom preset or focus it with the keyboard to reveal
the **×** button. V2 remembers manual changes across restarts. Each new file
gets its own name and starts with the full duration selected.

You can run `npm run dev` and `npm run dev:v2` side by side. V2 uses `out-v2/` for
build output and a separate `cosmo-downloader-v2-dev` profile under Electron's
application-data directory. Its settings, queue, history, logs, and caches are
separate from the current app. Downloaded media still uses the configured output
folder.

For an additional temporary profile, forward Electron arguments with a second
`--`: `npm run dev:v2 -- -- --user-data-dir=/absolute/path/to/profile`.

V2 components and styles are excluded from the current UI's TypeScript project
and Tailwind source scan. Check V2 separately with `npm run typecheck:v2`.
`npm run build` and packaged releases continue to use the current interface.
Keep redesign work in the V2 directories; edits to shared services, stores, and
components affect both interfaces when they use them.

## Local builds

### Windows installer

```bash
npm run build:win:local
```

Runs the full pipeline: fetch binaries -> typecheck -> bundle -> preflight symlink check -> `electron-builder`. The installer lands in `dist/cosmo-downloader-<version>-setup.exe`.

> `build:win` (no `:local`) skips the preflight and binary fetch steps. It is intended for CI, where those are handled separately.

### Linux AppImage (x64)

```bash
npm run build:linux:local
```

Runs the full Linux packaging flow: fetch binaries -> typecheck -> bundle -> `electron-builder` AppImage x64 packaging.

> `build:linux` (no `:local`) is the CI-oriented packaging command. Use `build:linux:local` for local release builds.

### macOS release

```bash
npm run build:mac:local
```

Runs the full macOS release flow on a Mac: fetch binaries for the current Mac architecture -> typecheck -> bundle -> `electron-builder` -> verify signing, Gatekeeper acceptance, and stapled notarization tickets.

Before running it, create a local `.env.mac.local` from `.env.mac.local.example` and populate:

- `APPLE_ID`
- `APPLE_APP_SPECIFIC_PASSWORD`
- `APPLE_TEAM_ID`
- optional `CSC_NAME`

The local script merges `.env.mac.local` into the current shell environment without overriding already exported values. Keep the real signing certificate in macOS Keychain.

> `build:mac` (no `:local`) is the CI-oriented packaging command. Use `build:mac:local` for local notarized release builds.

## Signing and notarization

### Windows code signing (optional)

For a signed installer, set these before building:

- `WIN_CSC_LINK` - base64-encoded `.pfx` certificate
- `WIN_CSC_KEY_PASSWORD` - the certificate password

If either is missing, an unsigned installer is produced. You can sanity-check a signed artifact with `npm run verify:win-signing`.

### macOS release secrets

For local notarized Mac builds, use `.env.mac.local` with Apple ID credentials.

For GitHub Actions macOS release jobs, configure these repository secrets:

- `CSC_LINK` - base64-encoded `.p12` export of the `Developer ID Application` certificate
- `CSC_KEY_PASSWORD` - password used when exporting that `.p12`
- `APPLE_API_KEY_P8` - App Store Connect Team API key contents
- `APPLE_API_KEY_ID` - App Store Connect API key ID
- `APPLE_API_ISSUER` - App Store Connect issuer UUID

Mac release uploads are split by architecture for manual downloads:

- native `arm64` DMG/ZIP
- native `x64` DMG/ZIP

Mac in-app auto-updates are also split by architecture:

- `latest-arm64-mac.yml`
- `latest-x64-mac.yml`

Older shipped Mac builds that still expect `latest-mac.yml` will need a one-time manual reinstall to pick up the new updater channel layout.

## Other scripts

| Script                      | What it does                                                 |
| --------------------------- | ------------------------------------------------------------ |
| `npm run lint`              | ESLint over the project                                      |
| `npm run licenses:generate` | Refresh notices for bundled npm code and assets              |
| `npm run format`            | Prettier write                                               |
| `npm run release:public`    | Prepare, tag, and trigger the public GitHub release workflow |
| `npm run typecheck`         | Node + web TS projects                                       |
| `npm run test`              | Vitest (one-shot)                                            |
| `npm run build:unpack`      | Unpacked build for local inspection (no installer)           |
