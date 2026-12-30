# Third-party notices

Dependency review: 2026-11-23.

Cosmo Downloader's [custom non-commercial license](LICENSE) covers its original
materials. Third-party components retain their own licenses and permissions,
including commercial use where their licenses permit it. The app invokes the
media tools as separate executables.

## Bundled media tools

| Component                               | Version / source                                                                                        | License                                                                                                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| yt-dlp                                  | [2026.12.12](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12)                                  | Source: Unlicense. The bundled PyInstaller executables contain GPLv3+ code and are distributed under GPLv3+.                                                                        |
| Deno                                    | [2.9.8](https://github.com/denoland/deno/releases/tag/v2.9.8)                                           | MIT, with additional notices for included dependencies.                                                                                                                             |
| FFmpeg and ffprobe, Windows             | [9.1, Gyan essentials](https://github.com/GyanD/codexffmpeg/releases/tag/9.1)                           | GPLv3-enabled static builds. Windows ARM64 currently uses the x64 media executables through Windows emulation and a native ARM64 Deno runtime.                                      |
| FFmpeg and ffprobe, Linux               | [9.1-69-g8cae55430e, FFmpeg-Builds](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-12-30-12-43) | GPL-enabled static builds for x64 / ARM64. |
| FFmpeg and ffprobe, macOS Intel         | [9.1, evermeet](https://evermeet.cx/ffmpeg/)                                                            | GPLv3-enabled static builds.                                                                                                                                                        |
| FFmpeg and ffprobe, macOS Apple Silicon | [9.1, OSXExperts](https://www.osxexperts.net/)                                                          | GPL-enabled static builds; retain the notices and configuration supplied by the provider.                                                                                           |

The yt-dlp executables include the EJS challenge solver. Deno 2.9.8 meets
yt-dlp's [minimum supported Deno version of 2.3.0](https://github.com/yt-dlp/yt-dlp/wiki/EJS).
No separate Python installation or EJS package download is required for these
official standalone executables.

The checked-in [license texts](resources/licenses/) include yt-dlp's Unlicense,
its complete upstream `THIRD_PARTY_LICENSES.txt`, Deno's MIT license, and GPLv3.
Archive-provided license, copyright, notice, author and README files from
verified archives are retained under `resources/bin/<platform-arch>/licenses/`.
The Apple Silicon downloads use a [versioned mirror of the original ZIPs](https://github.com/f8924919/yt-gui/releases/tag/bin-ffmpeg-mac-arm64-9.1-b7f34412).
The downloader checks each ZIP before extraction, then verifies the named
executable against the original OSXExperts checksum. Review the provider's
source and redistribution conditions separately before shipping.
Electron-builder copies these into the corresponding installed `resources/bin/`
directory and copies the project license and shared notices into
`resources/licenses/` (`Contents/Resources/` inside a macOS app).

## Application dependencies and assets

Electron is MIT-licensed and includes Chromium, Node.js, and other dependencies
under their own terms. Preserve the `LICENSE.electron.txt` and
`LICENSES.chromium.html` files supplied by Electron when redistributing packages.
The exact npm versions are recorded in [package-lock.json](package-lock.json).

React, React DOM, Zustand, i18next, react-i18next, Electron Toolkit utilities,
electron-log, electron-updater, Radix Slot, clsx, tailwind-merge, Tailwind CSS,
shadcn CSS utilities, shadcn/ui Message Scroller (`@shadcn/react`), Iconify React,
and Tabler Icons use MIT licenses. Class Variance Authority uses Apache-2.0.
Space Grotesk uses SIL Open Font License 1.1.
The flag icon collection uses MIT and the SVG Logos collection uses CC0-1.0.
Trademarks remain with their respective owners. Their notices and those of
bundled npm dependencies are collected
in `resources/licenses/npm-THIRD_PARTY_LICENSES.txt` by `npm run licenses:generate`,
which also runs during builds.

## Source and redistribution

For yt-dlp, use the [tagged source](https://github.com/yt-dlp/yt-dlp/tree/2026.12.12)
and the dependency source references in its third-party license file. Deno's
[tagged source](https://github.com/denoland/deno/tree/v2.9.8) includes its runtime
and dependency build configuration.

For FFmpeg, retain the source revisions, configuration, patches, and dependency
information matching the actual binaries you distribute:

- Windows: [Gyan build information](https://www.gyan.dev/ffmpeg/builds/) and the
  [9.1 release](https://github.com/GyanD/codexffmpeg/releases/tag/9.1).
- Linux uses [FFmpeg revision 8cae55430e](https://github.com/FFmpeg/FFmpeg/tree/8cae55430ea92043a11c43772bb6b8c47d2a6fde)
  and the [dated build scripts and dependency recipes](https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/f9657781b2b015692f7de1cbb54cb5a8301eb323).
- macOS Intel: [evermeet build and source information](https://evermeet.cx/ffmpeg/).
- macOS Apple Silicon: [OSXExperts build instructions and source link](https://www.osxexperts.net/).

The providers' build scripts have their own licenses; those licenses do not replace
the licenses of the FFmpeg executables or their compiled dependencies. In
particular, these builds include GPL components such as x264/x265 and must not be
described simply as LGPL-only FFmpeg.

When distributing GPL-covered binaries, supply the matching Corresponding Source
and build materials using a method allowed by the applicable GPL version, and
retain required notices and license texts. An upstream homepage or a link to a
moving source branch alone is not a replacement for that obligation. See the
[GPLv3 text](resources/licenses/GPL-3.0.txt) and
[FFmpeg licensing information](https://ffmpeg.org/legal.html). Updating these
notices does not itself create or host a source distribution for a public release.

The downloader records the artifact URLs, pre-signing executable SHA-256
checksums, input checksums and source references in
`resources/bin/<platform-arch>/binary-provenance.json`. Keep the relevant
record with each package. The [binary verification procedure](docs/BINARY_PROVENANCE.md)
describes the release evidence and outstanding source review.
