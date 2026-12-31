<div align="center">

<img src="build/icon.png" alt="Cosmo Downloader" width="128" height="128" />

# Cosmo Downloader

A high-performance video downloader for power users who value speed and aesthetics.

[![Latest release](https://img.shields.io/github/v/release/seckinaktunc/cosmo-downloader?style=flat-square)](https://github.com/seckinaktunc/cosmo-downloader/releases)
[![Platform](https://img.shields.io/badge/platforms-Windows%20%7C%20Linux%20%7C%20macOS-blue?style=flat-square)](https://cosmodownloader.app/docs/download)
[![License](https://img.shields.io/badge/license-Non--Commercial-orange?style=flat-square)](LICENSE)

<p align="center">
  <img src="docs/screenshots/main.png" alt="Cosmo Downloader V2 showing all export settings for Rick Astley’s Never Gonna Give You Up" width="100%" />
  <img src="docs/screenshots/settings.png" alt="Preferences including theme and ambient light controls" width="49%" />
  <img src="docs/screenshots/logs.png" alt="Logs for the selected video" width="49%" />
  <img src="docs/screenshots/compact.png" alt="Compact mode with the selected video, preset, save location and Start download button" width="73%" />
</p>
</div>

> **Now available on all operating systems!**

Cosmo Downloader wraps the raw power of **yt-dlp** and **FFmpeg** in a modern UI, giving you fine-grained control over codecs, bitrate, resolution, and more. Behind the scenes it also bundles **Deno** as yt-dlp's local JavaScript runtime and **ffprobe** for media inspection. No pay-walls, no ads; just a powerful, user-friendly and sexy downloader.

<div align="center">

**Download the latest release:** https://github.com/seckinaktunc/cosmo-downloader/releases

</div>

## About

I started building this out of necessity and kept working on it out of passion. Every other video downloader I tried was either pay-walled, ad-filled, or barely worked. Now that I can reliably use it myself, I'm genuinely excited to finally share it with people.

If it helps you, that's enough for me. If you have ideas, issues, or want to contribute; please do.

- **Zero external installs:** `yt-dlp`, `Deno`, `ffmpeg`, and `ffprobe` ship bundled
- **Local-only:** No telemetry, no analytics, no account required

## Features

### Downloading

- Paste any URL [supported by yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md)
- Video + audio or audio-only extraction
- Thumbnail download / copy
- Trim / clip with in and out timecodes

### Format & control

- **Currently supported formats:** `mp4`, `mkv`, `mov`, `webm`, `mp3`, `wav`
- **Video codecs:** `av1`, `vp9`, `prores`, `h265`, `h264`, or `auto`
- **Audio codecs:** `opus`, `vorbis`, `aac`, `mp3`, `wav`, or `auto`
- Resolution and bitrate selection (up to 4K/20mbps/320kbps)
- Hardware acceleration (if your system supports it)

### UX

- Editable queue with one download at a time by default and up to five in Preferences
- Persistent download history with re-queue option
- Live per-download log viewer
- Manual link entry and optional automatic paste and clipboard prefetch
- Browser cookie import for age-restricted content (check [Supported Browsers](https://github.com/yt-dlp/yt-dlp/issues/11352#issuecomment-2438518560))
- Auto-update checks via GitHub Releases
- Editable per-video download location and filename rules

## Documentation

[Download and install Cosmo Downloader](https://cosmodownloader.app/docs/download) or [browse the documentation](https://cosmodownloader.app/docs) for setup, usage, troubleshooting, and release notes.

## Contributing

Issues and PRs welcome. For non-trivial changes, please open an issue first to discuss the approach before submitting a PR. Contributions are accepted under the same [license](LICENSE) as the project.

## License

Released under a **[Custom Non-Commercial License](LICENSE)**. Personal use and modification are permitted; commercial use requires prior written permission.

These terms cover Cosmo Downloader's original materials. Bundled third-party components retain their own licenses, including the GPL licenses for the yt-dlp and FFmpeg executables. See [Third-party notices](THIRD_PARTY_NOTICES.md) for the current bundled versions, license texts, and source information.
