import assert from "node:assert/strict";
import { test } from "node:test";
import { getPlatformDownloads } from "./releases.ts";

const base = "https://github.com/seckinaktunc/cosmo-downloader/releases";
const latest = `${base}/latest`;
const release = {
  tag_name: "v2.10.3",
  draft: false,
  prerelease: false,
  assets: ["-mac-x64.zip", "-mac-arm64.dmg", ".AppImage", "-mac-x64.dmg", "-setup.exe"].map(
    (suffix) => {
      const name = `cosmo-downloader-2.10.3${suffix}`;
      return {
        name,
        browser_download_url: `${base}/download/v2.10.3/${name}`,
        state: "uploaded",
        size: 42,
      };
    },
  ),
};

test("selects the two DMGs, Windows installer and AppImage from the latest stable release", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json(release));
  assert.deepEqual(await getPlatformDownloads(), {
    latest,
    windows: release.assets[4].browser_download_url,
    linux: release.assets[2].browser_download_url,
    macArm64: release.assets[1].browser_download_url,
    macX64: release.assets[3].browser_download_url,
  });
  const [url, options] = request.mock.calls[0].arguments;
  assert.equal(
    url,
    "https://api.github.com/repos/seckinaktunc/cosmo-downloader/releases/latest",
  );
  assert.equal(options.redirect, "manual");
  assert.equal(new Headers(options.headers).has("authorization"), false);
  assert.ok(options.next.revalidate > 0);
});

test("uses the site's optional GitHub binding only for the fixed release lookup", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () => Response.json(release));
  const links = await getPlatformDownloads("test-only");
  assert.equal(request.mock.callCount(), 1);
  const [url, options] = request.mock.calls[0].arguments;
  assert.equal(url, "https://api.github.com/repos/seckinaktunc/cosmo-downloader/releases/latest");
  assert.equal(new Headers(options.headers).get("authorization"), "Bearer test-only");
  assert.equal(options.redirect, "manual");
  assert.equal(links.windows, release.assets[4].browser_download_url);
  assert.equal(JSON.stringify(links).includes("test-only"), false);
});

test("a bad installer falls back independently without following a supplied URL", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      ...release,
      assets: [
        null,
        release.assets[0],
        { ...release.assets[1], state: "pending" },
        { ...release.assets[2], size: 0 },
        release.assets[3],
        {
          ...release.assets[4],
          browser_download_url: "https://example.invalid/installer.exe",
        },
      ],
    }),
  );
  assert.deepEqual(await getPlatformDownloads(), {
    latest,
    windows: null,
    linux: null,
    macArm64: null,
    macX64: release.assets[3].browser_download_url,
  });
});

test("invalid releases and failed requests only expose the trusted release page", async (t) => {
  for (const response of [
    Response.json({ ...release, draft: true }),
    Response.json({ ...release, prerelease: true }),
    Response.json({ ...release, tag_name: "v2.10.3-preview" }),
    Response.json({ ...release, assets: null }),
    Response.json(release, {
      status: 302,
      headers: { Location: "https://example.invalid/release" },
    }),
    new Response("rate limit", { status: 403 }),
    new Response("not JSON"),
    null,
  ]) {
    const request = t.mock.method(globalThis, "fetch", async () => {
      if (!response) throw new Error("timeout");
      return response;
    });
    assert.deepEqual(await getPlatformDownloads(), {
      latest,
      windows: null,
      linux: null,
      macArm64: null,
      macX64: null,
    });
    request.mock.restore();
  }
});
