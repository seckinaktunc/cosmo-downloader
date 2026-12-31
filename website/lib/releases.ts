const repository = "seckinaktunc/cosmo-downloader";
const releases = `https://github.com/${repository}/releases`;

export type PlatformDownloadLinks = {
  latest: string;
  windows: string | null;
  linux: string | null;
  macArm64: string | null;
  macX64: string | null;
};

const fallback: PlatformDownloadLinks = {
  latest: `${releases}/latest`,
  windows: null,
  linux: null,
  macArm64: null,
  macX64: null,
};

// Keep this list in sync with scripts/verify-release-assets.mjs. Only link
// to an uploaded installer from this exact repository and stable release.
function installerLinks(release: unknown): PlatformDownloadLinks {
  if (
    !release ||
    typeof release !== "object" ||
    !("draft" in release && release.draft === false) ||
    !("prerelease" in release && release.prerelease === false) ||
    !("tag_name" in release && typeof release.tag_name === "string") ||
    !/^v\d+\.\d+\.\d+$/.test(release.tag_name) ||
    !("assets" in release && Array.isArray(release.assets))
  ) {
    return fallback;
  }

  const { tag_name: tag, assets } = release;
  const installer = (suffix: string) => {
    const name = `cosmo-downloader-${tag.slice(1)}${suffix}`;
    const url = `${releases}/download/${tag}/${name}`;
    return assets.some(
      (asset) =>
        asset?.name === name &&
        asset.state === "uploaded" &&
        Number.isSafeInteger(asset.size) &&
        asset.size > 0 &&
        asset.browser_download_url === url,
    )
      ? url
      : null;
  };

  return {
    latest: fallback.latest,
    windows: installer("-setup.exe"),
    linux: installer(".AppImage"),
    macArm64: installer("-mac-arm64.dmg"),
    macX64: installer("-mac-x64.dmg"),
  };
}

export async function getPlatformDownloads(token?: string): Promise<PlatformDownloadLinks> {
  try {
    const response = await fetch(
      `https://api.github.com/repos/${repository}/releases/latest`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "cosmodownloader.app",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        // Workers support manual redirects. The response.ok check rejects all 3xx
        // responses without following a redirect to another host.
        redirect: "manual",
        signal: AbortSignal.timeout(4000),
        next: { revalidate: 1800 },
      },
    );
    return response.ok ? installerLinks(await response.json()) : fallback;
  } catch {
    // GitHub may time out or rate-limit the request during prerendering.
    return fallback;
  }
}
