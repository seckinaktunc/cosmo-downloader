# Cosmo Downloader website

The Next.js site, Fumadocs content and Cloudflare Worker live here. The website and desktop app use separate npm lockfiles and release independently. The site builds the current V2 renderer from this checkout. No second repository, Electron runtime, FFmpeg or yt-dlp is needed to serve the demo.

## Local development

Use Node 24. From the repository root, install the desktop dependencies once if they are missing. On a site-only build machine, `npm ci --ignore-scripts` at the root skips the Electron download. On a desktop development machine, keep the normal desktop installation.

```sh
npm ci --prefix website
npm --prefix website run dev
```

Open [localhost:3000](http://localhost:3000). The site starts by building the embedded UI once. After changing `website/demo` or the renderer, run `npm --prefix website run build:demo` and refresh. The Next.js pages reload during development. Use localhost or HTTPS for browser APIs such as `crypto.randomUUID()`. For a phone on a separate device use a trusted HTTPS preview.

## What runs in the browser

- Vite loads the desktop HTML shell, React app, CSS, translations, icons and stores from `src/renderer`. Its entry point for the website is `demo/main.tsx`. The generated `public/cosmo-demo` folder is ignored.
- The typed substitute for the preload API in `demo/bridge.ts` uses local examples, simulated progress, a sample clipboard and an in-memory queue and history. No link is submitted to a media service. The demo cannot save media, open local folders, update software or access Electron. A content policy blocks network connections inside the frame.
- `demo/Tutorial.tsx` follows the app controls and stores. The eight steps support manual interaction and guided actions. The page displays instructions below the app. The frame sends the current target bounds to keep phone controls visible. Choosing another workflow dismisses the guide and leaves the app interactive. Escape or **Skip tutorial** dismisses the guide. **Replay tutorial** reloads the frame with fresh sample data. The browser remembers completion or skipping under `cosmo:tutorial:v1` when local storage is available.
- On narrow screens **Try demo** opens the same UI with zoom, fit and swipe controls. Completing the tour returns to the installer buttons. On desktop the demo stays visible. Only completion highlights the downloads, using a neutral outline and tint. The floating panel shares the demo frame's corners, blur, outline and shadow. The background rings are centered on the frame, excluding the tutorial.
- The site uses the renderer's buttons, badges, tooltips, menu, app mark and icons directly. Thin site adapters add normal links and missing platform and repository icons. The font build serves one local copy of Google Sans Flex and its license for the site, docs and demo. The website fetches public GitHub project details and installer information separately from the demo. Unavailable or unrecognized assets link to the project's latest release page. The macOS menu offers Apple silicon and Intel.
- No private variables are required to run the demo. The production Worker uses its existing server-side `GITHUB_TOKEN` binding for GitHub stats and installer discovery. Local development can use anonymous requests. Keep local environment files, Wrangler credentials and build output out of Git.

## Demo window

The site and Electron share the startup dimensions and compact width from `src/shared/windowGeometry.ts`. After startup, both fit the expanded window to the export rows measured by the renderer. Compact height follows the measured header and bottom bar. With fresh Windows settings the fitted sizes are 1180 × 808 and 864 × 161. The site scales both modes by the same factor when space is limited.

The demo chooses Windows, macOS or Linux controls from the browser’s reported desktop platform. Unidentified devices use Windows controls. Minimize keeps the current session, maximize fills the preview area, and close discards the sample session. The browser window is unaffected. Compact mode disables maximize and remembers the prior expanded state.

Drag an empty part of the title bar. The window passes behind the left panel and tutorial hint. Motion springs the window home when the pointer is released or the drag is interrupted. Users who prefer reduced motion get an immediate return. The search field and controls keep their own interactions. Minimizing or closing the demo leaves both panels and the background in place.

## Checks

Run these from the repository root. The Worker build runs the demo build and the Next.js build.

```sh
npm --prefix website run lint
npm --prefix website test
npm --prefix website run build:worker
npm --prefix website run types:check
npm --prefix website run start -- --hostname 127.0.0.1 --port 3070
```

In another terminal, run `npm --prefix website run test:demo`. It uses installed Edge on Windows or Chrome elsewhere through Playwright. `COSMO_BROWSER` can select another installed Chromium channel. `COSMO_PREVIEW_URL` can point at a different localhost port. To exercise the Worker directly, run `npx wrangler dev --local --ip 127.0.0.1 --port 3070` from this directory in place of Next start, after building the Worker.

The website workflow runs the browser checks against the locally packaged Worker without publishing. Keep `keep_names` disabled in Wrangler so the inline theme script remains self-contained. Changes confined to `website/` skip the desktop quality workflow. The desktop installer excludes the website.

## Separate Cloudflare deployment

The existing Worker configuration is in `wrangler.jsonc`. The live Worker name is `cosmo-downloder-website`, including the original spelling. It binds `.open-next/assets` and runs `.open-next/worker.js`. Next uses Webpack so its server files can be traced relative to this directory while compiling the shared button variants from the parent project.

To publish an approved build manually, run `npx wrangler deployments status` from `website` and record the current version for rollback. Upload the tested build with `npx wrangler versions upload --keep-vars`. On the version preview, check the tutorial, docs and all four installer destinations. Deploy that exact version with `npx wrangler versions deploy <version-id>@100%` and verify [the production site](https://cosmodownloader.app/). This flow preserves the existing domain and repository connection.

For Git-based deployments from this repository, connect the existing Worker to the combined repository. Set the root directory to `website` and use Node 24. The following commands assume that working directory.

| Setting | Value |
| --- | --- |
| Build command | `npm ci --prefix .. --ignore-scripts && npm ci && npm run build:worker` |
| Deploy command | `npx wrangler deploy` |
| Watch paths from the repository root | `website/**`, `src/renderer/**`, `src/shared/**`, `src/preload/**`, `src/main/services/localSearch.ts`, `src/main/utils/ipcResult.ts`, `tsconfig.web.json`, `package*.json` |

The build command installs both lockfiles explicitly. Disable duplicate automatic installs if the Cloudflare project has them enabled. Keep deployment credentials in Cloudflare. Verify the homepage, docs, demo and installer links on a preview before switching the production connection. A website deployment does not require a desktop version bump, tag or GitHub release.
