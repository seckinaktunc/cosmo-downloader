# Disclaimer

**Please read this before using Cosmo Downloader.**

## What Cosmo Downloader is

Cosmo Downloader is a graphical user interface around well-known open-source media tooling - primarily [**yt-dlp**](https://github.com/yt-dlp/yt-dlp) and [**FFmpeg**](https://ffmpeg.org/), with bundled Deno as yt-dlp's local JavaScript runtime and `ffprobe` for media inspection. It does not contain its own extraction or decoding logic; it orchestrates these underlying tools on your behalf. It does not circumvent any platform's technical protection measures (DRM, encryption, access control). If yt-dlp or FFmpeg cannot handle a given resource, neither can Cosmo Downloader.

## Your responsibility

You — the user — are **solely responsible** for how you use this software. That includes:

- Complying with the **terms of service** of any site you download from.
- Respecting **copyright**, **intellectual property rights**, and any applicable licensing of the content you download.
- Complying with the **laws of your jurisdiction** regarding the acquisition, storage, modification, and redistribution of media.

Downloading content you do not own, do not have permission to download, or that is protected by terms you have agreed to, may constitute a breach of contract and/or infringement of intellectual property rights. The author of Cosmo Downloader does not condone and is not responsible for such use.

When in doubt — don't.

## "AS IS" — no warranty

The software is provided **"AS IS"**, without warranty of any kind, express or implied, including (but not limited to) the warranties of merchantability, fitness for a particular purpose, and non-infringement. The author will not be liable for any claim, damages, data loss, or other liability arising from your use of, or inability to use, the software.

See the [LICENSE](../LICENSE) for the full legal text.

## No affiliation

Cosmo Downloader is an independent project. It is **not affiliated with, endorsed by, or sponsored by**:

- YouTube, Google, or Alphabet
- TikTok or ByteDance
- Instagram, Facebook, or Meta
- Twitch or Amazon
- Twitter / X
- Vimeo, Reddit, SoundCloud, or any other platform

Trademarks and product names referenced in the app or its documentation are the property of their respective owners.

## Third-party components

Cosmo Downloader ships with third-party components (including yt-dlp, Deno, FFmpeg, `ffprobe`, Electron, and others). Those components are governed by their own licenses, which you must also respect. Nothing in this project grants you rights over those components beyond what their own licenses already grant.

The bundled yt-dlp executables contain GPLv3+ code; FFmpeg and `ffprobe` use GPL-enabled builds. Cosmo Downloader's custom non-commercial terms apply to its original materials and do not restrict the rights granted by those third-party licenses. See [Third-party notices](../THIRD_PARTY_NOTICES.md) for versions, license texts, source locations, and redistribution requirements.

## Reporting

If you believe Cosmo Downloader is being used or promoted in a way that violates the above, please open an [issue](https://github.com/seckinaktunc/cosmo-downloader/issues).
