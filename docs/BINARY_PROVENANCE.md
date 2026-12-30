# Media tool verification and release records

`scripts/download-binaries.mjs` resolves the tool versions in
`src/shared/binaryVersions.json` against exact URLs in
[`scripts/binary-digests.json`](../scripts/binary-digests.json). No automatic
checksum refresh is performed. Missing pins and digest mismatches stop the
download before the staged file replaces an installed tool.

## How to verify a candidate

1. Start in a clean workspace for the target architecture. Use
   `npm run download:binaries:current -- --force` to reacquire reviewed inputs.
   The CI path always refreshes these inputs. Local cache hits require the same
   URL, input checksum and matching executable bytes from the previous verified
   extraction. Replace a local cache with a fresh download if the workspace
   or its receipts could have been modified together.
2. Inspect `resources/bin/<platform-arch>/binary-provenance.json`. Compare each
   recorded hash with a separate SHA-256 calculation of the file before platform
   signing. Record platform and architecture, application revision, dependency
   lock hash, version output, FFmpeg and FFprobe build flags, release artifact
   digest and platform signature checks. On Windows ARM64 the bundled FFmpeg
   and yt-dlp executables use x64 emulation.
3. Retain the bundled notices and the actual matching source materials,
   dependency versions, patches, build configuration and instructions. Check
   that the distribution mechanism provides recipients access to those
   materials as required by each applicable license. Keep evidence of the
   public source location, integrity and availability with the release.
   A release record alone cannot satisfy that review.
4. Test installation, tool invocation, local media and shutdown on each target.
   Linux verification inspects the desktop launcher and starts the AppImage
   twice under Xvfb, first on a normal non-root FUSE mount, then with extraction.
   The host must provide FUSE and support the Chromium sandbox. A failure in
   either path requires investigation before publishing.
5. If upstream removes a dated build, use a retained archive with the reviewed
   digest or select and audit a new build. Never substitute a rolling URL. Make
   a new review for an upstream rebuild even if the version string is unchanged.

## Evidence for the December 30, 2026 pins

| Provider | Reviewed data |
|---|---|
| [yt-dlp](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12) | GitHub release asset SHA-256 for each standalone executable. |
| [Deno](https://github.com/denoland/deno/releases/tag/v2.9.8) | GitHub release asset SHA-256 for six target ZIP archives. |
| [Gyan Windows FFmpeg](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) | GitHub release asset SHA-256 for the essentials ZIP. |
| [FFmpeg-Builds Linux](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/tag/autobuild-2026-12-30-12-43) | Dated x64 and ARM64 GPL archive digests, [FFmpeg revision](https://github.com/FFmpeg/FFmpeg/tree/8cae55430ea92043a11c43772bb6b8c47d2a6fde) and [build recipe](https://github.com/FFmpeg-Builds/FFmpeg-Builds/tree/f9657781b2b015692f7de1cbb54cb5a8301eb323). |
| [Evermeet Intel macOS](https://evermeet.cx/ffmpeg/) | Calculated SHA-256 for each 9.1 ZIP after verifying its detached signature against fingerprint `20F6 EA3E 0CFD 6B4C 5344 7A73 476C 4B61 1A66 0874`. |
| [OSXExperts Apple Silicon](https://www.osxexperts.net/) | Published 9.1 SHA-256 for each executable. The ZIP is a transport container. Only the named member is extracted into temporary storage and checked before installation. |

The first four providers expose SHA-256 values in GitHub's release metadata.
Record the exact release tag, not just a release page URL. A digest authenticates
the selected bytes relative to the reviewed pin. It cannot establish the
trustworthiness of an initial provider or a compromised distribution service.
Recheck available upstream signatures independently when updating pins.

## Remaining release review

Archive the exact matching source and build materials for the selected
artifacts. The Apple Silicon provider currently describes its downloadable
files as intended for educational use. Confirm distribution rights and
corresponding source availability before shipping those binaries, or replace
the build with a reviewed alternative. Verify that the published checksums
still match when the provider is reachable. Refer to the
[third-party notices](../THIRD_PARTY_NOTICES.md),
[GPLv3 section 6](../resources/licenses/GPL-3.0.txt) and
[FFmpeg licensing page](https://ffmpeg.org/legal.html).
