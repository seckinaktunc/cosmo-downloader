import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { after, test } from "node:test";

const address = new URL(process.env.COSMO_PREVIEW_URL ?? "http://127.0.0.1:3070");
if (!["127.0.0.1", "localhost"].includes(address.hostname))
  throw new Error("Run the demo checks against a local preview.");

const browser = await chromium.launch({
  channel:
    process.env.COSMO_BROWSER ?? (process.platform === "win32" ? "msedge" : "chrome"),
});
after(() => browser.close());

async function visit(t, mobile = false, { platform, motion = false } = {}) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1536, height: 925 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: motion ? "no-preference" : "reduce",
    acceptDownloads: false,
  });
  const failures = [];
  t.after(async () => {
    await page.close();
    assert.deepEqual(failures, []);
  });
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("download", () => failures.push("Unexpected download"));
  page.on("popup", () => failures.push("Unexpected popup"));
  page.on("request", (request) => {
    if (request.frame() === page.mainFrame()) return;
    const url = new URL(request.url());
    if (url.origin !== address.origin || ["xhr", "fetch"].includes(request.resourceType()))
      failures.push("Unexpected network request in demo " + url.origin);
  });
  if (platform)
    await page.addInitScript((value) => {
      Object.defineProperty(navigator, "platform", { get: () => value });
    }, platform);
  page.setDefaultTimeout(10000);
  await page.goto(address.href, { waitUntil: "domcontentloaded" });
  const frame = page.frameLocator('iframe[title="Cosmo Downloader interactive demo"]');
  const step = (name) => page.locator(`[data-step="${name}"]`);
  const proceed = (name) => step(name).locator(".cosmo-guide-next").click();
  const highlights = page.locator('#platform-downloads [data-active="true"]');
  return { page, frame, step, proceed, highlights };
}

test("documentation links to all four installers and exports usable Markdown", async (t) => {
  const { page } = await visit(t);
  assert.match(await page.title(), /Cosmo Downloader/);
  assert.ok(await page.locator('meta[name="description"]').getAttribute("content"));
  await page.goto(new URL("/docs", address).href);
  await page.locator('article a[href="/docs/download"]').first().click();
  await page.getByRole("heading", { level: 1, name: "Download", exact: true }).waitFor();
  assert.equal(
    await page.locator('link[rel="canonical"]').getAttribute("href"),
    "https://cosmodownloader.app/docs/download",
  );
  const releases = "https://github.com/seckinaktunc/cosmo-downloader/releases/";
  for (const [label, suffix] of [
    ["Windows x64", "-setup.exe"],
    ["macOS for Apple silicon", "-mac-arm64.dmg"],
    ["macOS for Intel", "-mac-x64.dmg"],
    ["Linux x64", ".AppImage"],
  ]) {
    const url = await page.locator("article").getByRole("link", { name: label }).getAttribute("href");
    assert.ok(
      url === releases + "latest" ||
        (url.startsWith(releases + "download/") && url.endsWith(suffix)),
      label,
    );
  }
  const markdown = await fetch(new URL("/llms.mdx/docs/download/content.md", address));
  assert.ok(markdown.ok);
  const text = await markdown.text();
  assert.match(text, /cosmodownloader\.app\/docs\/download/);
  assert.doesNotMatch(text, /<InstallerLinks/);
});

test("manual tour uses the actual controls, simulates a download and highlights the installers", async (t) => {
  const { page, frame, step, proceed, highlights } = await visit(t);
  await proceed("welcome");
  await frame.getByRole("combobox").fill("Catharsis");
  await step("choose").waitFor();
  await frame
    .getByRole("option", { name: /Catharsis/ })
    .first()
    .click();
  await step("format").waitFor();
  await frame
    .getByRole("radiogroup", { name: "Output format" })
    .locator('label:has([role="radio"][value="mp3"])')
    .click();
  await step("trim").waitFor();
  await frame.locator('[data-slot="slider-thumb"][aria-label="Start"]').press("ArrowRight");
  await proceed("trim");
  await frame.locator("#media-overview-toggle").click();
  await frame.locator('#media-overview [data-slot="media-actions"] button').first().click();
  await step("start").waitFor();
  await frame
    .locator('[data-slot="app-bottom-bar"] button:has([data-name="cosmo"])')
    .click();
  await step("progress").waitFor();
  assert.equal(await highlights.count(), 0);
  await step("history").waitFor();
  await frame.getByRole("tab", { name: "History" }).click();
  await highlights.first().waitFor();
  assert.equal(await highlights.count(), 3);
  await frame.getByText("Catharsis", { exact: true }).first().waitFor();
  for (const link of await page.locator("#platform-downloads a").all()) {
    assert.match(
      await link.getAttribute("href"),
      /^https:\/\/github\.com\/seckinaktunc\/cosmo-downloader\/releases\//,
    );
  }
  for (const button of await highlights.all()) {
    const colors = await button.evaluate((el) => {
      const style = getComputedStyle(el);
      // Convert CSS colors, including OKLab alpha tints, to sRGB channels.
      const ctx = document.createElement("canvas").getContext("2d");
      return [style.color, style.backgroundColor, style.borderTopColor].map((value) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = value;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
      });
    });
    for (const [r, g, b] of colors)
      assert.ok(
        Math.max(r, g, b) - Math.min(r, g, b) <= 1,
        "Completion uses neutral colors",
      );
  }
  await page.getByRole("button", { name: "Download for macOS" }).click();
  await page.getByRole("menuitem", { name: /Apple silicon/ }).waitFor();
  await page.getByRole("menuitem", { name: /Intel/ }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Replay tutorial" }).click();
  await step("welcome").waitFor();
  assert.equal(await highlights.count(), 0);
});

test("Skip, Back, Escape and replay work without triggering completion", async (t) => {
  const { page, frame, step, proceed, highlights } = await visit(t);
  await proceed("welcome");
  await step("search").getByText("Back").click();
  await step("welcome").getByText("Skip tutorial").click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await frame.locator('[data-slot="app-header"]').waitFor();
  assert.equal(await page.locator("[data-step]").count(), 0);
  await page.getByRole("button", { name: "Replay tutorial" }).click();
  await proceed("welcome");
  await frame.locator("#inline-end-input").press("Escape");
  await step("search").waitFor({ state: "detached" });
  assert.equal(await highlights.count(), 0);
  await frame.getByRole("button", { name: "Compact mode" }).click();
  await page.locator('iframe[width="864"]').waitFor();
  await frame.getByRole("button", { name: "Compact mode" }).click();
  await page.locator('iframe[width="1180"][height="808"]').waitFor();
});

test("mobile tour stays optional and returns to the highlighted platforms", async (t) => {
  const { page, step, proceed, highlights } = await visit(t, true);
  assert.equal(await page.locator("iframe").count(), 0);
  await page.getByRole("button", { name: "Try demo" }).tap();
  await step("welcome").waitFor();
  await page.waitForFunction(() => {
    const stage = document.querySelector("dialog [data-demo-stage]");
    return (
      stage &&
      stage.scrollWidth <= stage.clientWidth + 1 &&
      stage.scrollHeight <= stage.clientHeight + 1
    );
  });
  for (const name of ["Fit demo to screen", "Zoom in", "Zoom out"])
    await page.getByRole("button", { name }).tap();
  for (const name of [
    "welcome",
    "search",
    "choose",
    "format",
    "trim",
    "overview",
    "queue",
    "start",
    "history",
  ])
    await proceed(name);
  await page.locator("dialog[open]").waitFor({ state: "detached" });
  await highlights.first().waitFor();
  assert.equal(await highlights.count(), 3);
  // The native close event schedules React's removal of the mobile frame.
  await page.locator("dialog iframe").waitFor({ state: "detached" });
  assert.equal(await page.locator("iframe").count(), 0);
});

test("switching layouts releases the modal and preserves the option to replay", async (t) => {
  const { page, frame, step } = await visit(t);
  await step("welcome").waitFor();
  await page.setViewportSize({ width: 820, height: 900 });
  await page.getByRole("button", { name: "Try demo" }).click();
  await step("welcome").getByText("Skip tutorial").click();
  await page.getByRole("dialog").getByText("Replay tutorial").waitFor();
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.locator("dialog[open]").waitFor({ state: "detached" });
  await page.locator("dialog iframe").waitFor({ state: "detached" });
  await frame.locator('[data-slot="app-header"]').waitFor();
  assert.equal(await page.locator("iframe").count(), 1);
  await page.getByRole("button", { name: "Replay tutorial" }).click();
  await step("welcome").waitFor();
});

test("a swipe across the export panel pans the zoomed mobile demo", async (t) => {
  const { page, frame, step } = await visit(t, true);
  await page.getByRole("button", { name: "Try demo" }).tap();
  await step("welcome").getByText("Skip tutorial").tap();
  const viewport = page.locator("dialog [data-demo-stage]");
  const tabs = await frame.getByRole("tab", { name: "Export Settings" }).boundingBox();
  assert.ok(tabs);
  const touch = await page.context().newCDPSession(page);
  const start = await viewport.evaluate((el) => el.scrollLeft);
  const y = Math.round(tabs.y + tabs.height / 2);
  for (let i = 0; i <= 10; i++) {
    await touch.send("Input.dispatchTouchEvent", {
      type: i === 0 ? "touchStart" : "touchMove",
      touchPoints: [{ x: 280 - i * 15, y }],
    });
  }
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForFunction(
    (left) => document.querySelector("dialog [data-demo-stage]").scrollLeft > left + 50,
    start,
  );
});

test("the site buttons match the renderer at the site's root scale", async (t) => {
  const { page, step, proceed } = await visit(t);
  const style = (button) =>
    button.evaluate((node) => {
      const css = getComputedStyle(node);
      const rem = parseFloat(getComputedStyle(node.ownerDocument.documentElement).fontSize);
      return {
        height: parseFloat(css.height) / rem,
        radius: (parseFloat(css.borderTopLeftRadius) / rem).toFixed(3),
        size: parseFloat(css.fontSize) / rem,
        weight: css.fontWeight,
        background: css.backgroundColor,
        color: css.color,
      };
    });
  const docs = page.getByRole("link", { name: "Documentation", exact: true });
  assert.deepEqual(
    await style(docs),
    await style(step("welcome").locator(".cosmo-guide-next")),
  );
  await proceed("welcome");
  const github = page.getByRole("link", { name: "View on GitHub", exact: true });
  assert.deepEqual(
    await style(github),
    await style(step("search").getByRole("button", { name: "Back", exact: true })),
  );
});

test("the guide sits outside the app and never blocks free exploration", async (t) => {
  const { page, frame, step, proceed, highlights } = await visit(t);
  await proceed("welcome");
  await step("search").waitFor();
  const app = await page.locator("iframe").boundingBox();
  const bar = await step("search").boundingBox();
  assert.ok(app && bar && bar.y >= app.y + app.height - 1);
  const marker = frame.locator(".cosmo-guide-ring");
  await marker.waitFor();
  assert.deepEqual(
    await marker.evaluate((el) => {
      const layer = getComputedStyle(el.parentElement);
      return [
        getComputedStyle(el).borderTopWidth,
        layer.pointerEvents,
        layer.backdropFilter,
        layer.backgroundColor,
      ];
    }),
    ["2px", "none", "none", "rgba(0, 0, 0, 0)"],
  );
  await frame.getByRole("tab", { name: "Preferences" }).click();
  await frame.getByRole("tab", { name: "Preferences", selected: true }).waitFor();
  await page.getByRole("button", { name: "Replay tutorial" }).waitFor();
  assert.equal(await highlights.count(), 0);
});

test("the panel floats one rem from each edge and the site shares the renderer font", async (t) => {
  const { page, frame, step } = await visit(t);
  await step("welcome").waitFor();
  const checkFont = async (el) => {
    const { family, loaded } = await el.evaluate(async (node) => {
      const fonts = node.ownerDocument.fonts;
      await fonts.ready;
      return {
        family: getComputedStyle(node).fontFamily,
        loaded: [...fonts]
          .filter((font) => font.status === "loaded")
          .map((font) => font.family),
      };
    });
    assert.match(family, /^["']?Google Sans Flex/);
    assert.ok(loaded.includes("Google Sans Flex Variable"));
    assert.ok(loaded.every((name) => !name.includes("Space Grotesk")));
  };
  await checkFont(page.locator("h1"));
  await checkFont(frame.locator("body"));
  const panel = page.locator("[data-site-panel]");
  const spacing = await panel.evaluate((el) => {
    const { left, top, bottom } = el.getBoundingClientRect();
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return [
      left / rem,
      top / rem,
      (innerHeight - bottom) / rem,
      parseFloat(getComputedStyle(el).borderRadius) > 0,
    ];
  });
  assert.deepEqual(spacing, [1, 1, 1, true]);
  await page.goto(new URL("/docs", address).href);
  await checkFont(page.locator("h1").first());
});

test("the circles stay centered on the demo and both windows share the glass finish", async (t) => {
  const { page, step, proceed } = await visit(t);
  await step("welcome").waitFor();
  const inspect = async () => {
    const result = await page.evaluate(() => {
      const panel = document.querySelector("[data-site-panel]");
      const demo = document.querySelector("iframe");
      const rings = document
        .querySelector("[data-demo-stage]")
        .parentElement.querySelector(".cosmo-ripples");
      const finish = (el) => {
        const style = getComputedStyle(el);
        return [style.borderRadius, style.backdropFilter, style.boxShadow];
      };
      const center = (el) => {
        const rect = el.getBoundingClientRect();
        return [rect.x + rect.width / 2, rect.y + rect.height / 2];
      };
      return {
        left: finish(panel),
        right: finish(demo.parentElement),
        color: getComputedStyle(panel).backgroundColor,
        background: getComputedStyle(rings).backgroundImage,
        extendsLeft: rings.getBoundingClientRect().left < 0,
        offset: center(rings).map((x, i) => Math.abs(x - center(demo)[i])),
        overflow: document.documentElement.scrollWidth > innerWidth,
      };
    });
    assert.deepEqual(result.left, result.right);
    assert.match(result.left[1], /blur/);
    assert.match(result.color, /(?:oklab|rgba)\(0,? 0,? 0(?: \/|,) 0\.85\)/);
    assert.match(result.background, /repeating-radial-gradient/);
    assert.equal(result.extendsLeft, true);
    assert.ok(
      result.offset.every((n) => n < 1),
      JSON.stringify(result.offset),
    );
    assert.equal(result.overflow, false);
  };
  await inspect();
  await proceed("welcome");
  await step("search").waitFor();
  await page.setViewportSize({ width: 1024, height: 665 });
  await page.waitForFunction(
    () => document.querySelector("iframe").getBoundingClientRect().width < 630,
  );
  await inspect();
});

test("phone tour fits the search field and trim handles without manual zoom", async (t) => {
  const { page, frame, step } = await visit(t, true);
  await page.getByRole("button", { name: "Try demo" }).tap();
  for (const name of ["welcome", "search", "choose", "format"]) {
    await step(name).locator(".cosmo-guide-next").tap();
    if (name === "welcome" || name === "format") {
      await step(name === "welcome" ? "search" : "trim").waitFor();
      const ring = frame.locator(".cosmo-guide-ring");
      await ring.waitFor();
      await page.waitForFunction(() => {
        const el = document.querySelector("dialog iframe");
        const marker = el.contentDocument.querySelector(".cosmo-guide-ring");
        if (!marker) return false;
        const bounds = el.getBoundingClientRect();
        const scale = bounds.width / el.width;
        const rect = marker.getBoundingClientRect();
        return (
          bounds.x + scale * rect.left >= -1 &&
          bounds.x + scale * rect.right <= innerWidth + 1
        );
      });
      const rect = await ring.boundingBox();
      assert.ok(rect.width > 250 && rect.x >= -1 && rect.x + rect.width <= 391);
    }
  }
});

test("the demo fits export rows like Electron and restores the fitted height", async (t) => {
  const { page, frame, step } = await visit(t);
  await page.setViewportSize({ width: 2070, height: 1240 });
  await step("welcome").waitFor();
  const compact = () => frame.getByRole("button", { name: "Compact mode" }).click();
  const checkSize = async (width, height) => {
    await page.waitForFunction(
      ([w, h]) => {
        const el = document.querySelector("iframe");
        const rect = el.getBoundingClientRect();
        return (
          el.contentWindow.innerWidth === w &&
          el.contentWindow.innerHeight === h &&
          rect.width === w &&
          rect.height === h
        );
      },
      [width, height],
    );
  };
  // Dimensions observed in a fresh Windows Electron profile after the initial fit.
  await checkSize(1180, 808);
  await compact();
  await checkSize(864, 161);
  await compact();
  await checkSize(1180, 808);
  // Simulate a taller export row. This must work above the startup height too.
  const row = frame.getByRole("radiogroup", { name: "Output format" });
  await row.evaluate((el) => (el.style.paddingBottom = "32px"));
  await checkSize(1180, 840);
  await compact();
  await checkSize(864, 161);
  await compact();
  await checkSize(1180, 840);
  await row.evaluate((el) => el.style.removeProperty("padding-bottom"));
  await checkSize(1180, 808);
});

for (const [platform, desktop] of [
  ["Win32", "Windows"],
  ["MacIntel", "macOS"],
  ["Linux x86_64", "Linux"],
]) {
  test(desktop + " controls and compact window match the desktop geometry", async (t) => {
    const { page, frame, step } = await visit(t, false, { platform });
    const controls = frame.locator("[data-window-controls]");
    const iframe = page.locator("iframe");
    const action = (name) => controls.locator('[data-window-action="' + name + '"]');
    const compact = () => frame.getByRole("button", { name: "Compact mode" }).click();
    await step("welcome").waitFor();
    await controls.waitFor();
    assert.equal(await controls.getAttribute("data-platform"), desktop);
    assert.deepEqual(
      await controls
        .locator("button")
        .evaluateAll((nodes) => nodes.map((b) => b.getAttribute("aria-label"))),
      desktop === "macOS"
        ? ["Close", "Minimize", "Maximize"]
        : ["Minimize", "Maximize", "Close"],
    );
    const checkPositions = async () => {
      const search = await frame.getByRole("combobox").boundingBox();
      const buttons = await controls.boundingBox();
      assert.ok(
        desktop === "macOS"
          ? buttons.x + buttons.width <= search.x
          : search.x + search.width <= buttons.x,
      );
    };
    await checkPositions();
    const fitted = page.locator('iframe[width="1180"][height="808"]');
    await fitted.waitFor();
    const normal = await iframe.boundingBox();
    assert.ok(Math.abs(normal.height - (normal.width * 808) / 1180) < 1);
    await compact();
    await page.locator('iframe[width="864"]').waitFor();
    await checkPositions();
    assert.equal(await action("maximize").isDisabled(), true);
    assert.ok(
      Math.abs((await iframe.boundingBox()).width - (normal.width * 864) / 1180) < 1,
    );
    const contentHeight = await frame
      .locator("body")
      .evaluate((el) =>
        ["app-header", "app-bottom-bar"].reduce(
          (total, slot) =>
            total + el.querySelector('[data-slot="' + slot + '"]').offsetHeight,
          0,
        ),
      );
    assert.equal(Number(await iframe.getAttribute("height")), contentHeight);
    await compact();
    await fitted.waitFor();
    await action("maximize").click();
    await controls.getByRole("button", { name: "Restore" }).waitFor();
    // The caption changes before ResizeObserver delivers the new stage bounds.
    await page.waitForFunction((originalHeight) => {
      const stage = document.querySelector('[data-maximized="true"] [data-demo-stage]');
      const windowHeight = stage?.querySelector("iframe")?.getBoundingClientRect().height;
      return (
        windowHeight > originalHeight &&
        Math.abs(windowHeight - stage.getBoundingClientRect().height) < 1
      );
    }, normal.height);
    assert.ok((await iframe.boundingBox()).height > normal.height);
    await compact();
    await page.locator('iframe[width="864"]').waitFor();
    await compact();
    await controls.getByRole("button", { name: "Restore" }).click();
    await fitted.waitFor();
    await action("minimize").click();
    await page.getByRole("button", { name: "Restore window" }).click();
    await action("close").click();
    await page.getByRole("button", { name: "Reopen demo" }).waitFor();
    assert.equal(await iframe.count(), 0);
    await page.getByRole("button", { name: "Reopen demo" }).click();
    await controls.waitFor();
    await fitted.waitFor();
    assert.equal(page.url(), address.href);
  });
}

test("the title bar follows the pointer and springs home after release or interruption", async (t) => {
  const { page, frame, step } = await visit(t, false, { motion: true, platform: "Win32" });
  await step("welcome").waitFor();
  const demo = page.locator("[data-demo-window]");
  const start = await demo.boundingBox();
  const header = await frame.locator('[data-slot="app-header"]').boundingBox();
  const x = header.x + header.width * 0.15;
  const y = header.y + header.height / 2;
  for (const interrupt of [false, true]) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 150, y + 86, { steps: 7 });
    await page.waitForFunction(({ x, y }) => {
      const rect = document.querySelector("[data-demo-window]").getBoundingClientRect();
      return Math.abs(rect.x - x + 150) < 2 && Math.abs(rect.y - y - 86) < 2;
    }, start);
    if (interrupt)
      await frame
        .locator("header")
        .evaluate((el) => el.ownerDocument.defaultView.dispatchEvent(new Event("blur")));
    await page.mouse.up();
    await page.waitForFunction(({ x, y }) => {
      const rect = document.querySelector("[data-demo-window]").getBoundingClientRect();
      return Math.abs(rect.x - x) < 0.1 && Math.abs(rect.y - y) < 0.1;
    }, start);
    assert.equal(await frame.locator("header[data-dragging]").count(), 0);
  }
  await step("welcome").waitFor();
});

test("minimize and close preserve the panel, guide, stage and ring positions", async (t) => {
  const { page, frame, step } = await visit(t);
  const geometry = () =>
    page.evaluate(() => {
      const rect = (el) => {
        const { left, top, width, height } = el.getBoundingClientRect();
        return [left, top, width, height];
      };
      const stage = document.querySelector("[data-demo-stage]");
      return [
        document.querySelector("[data-site-panel]"),
        document.querySelector("section[aria-label='Interactive demo']"),
        stage,
        stage.parentElement.querySelector(".cosmo-ripples"),
      ].map(rect);
    });
  const controls = frame.locator("[data-window-controls]");
  await step("welcome").waitFor();
  for (const maximized of [false, true]) {
    if (maximized) {
      await controls.getByRole("button", { name: "Maximize" }).click();
      await controls.getByRole("button", { name: "Restore" }).waitFor();
    }
    const before = await geometry();
    for (const [control, button] of [
      ["Minimize", "Restore window"],
      ["Close", "Reopen demo"],
    ]) {
      await controls.getByRole("button", { name: control }).click();
      const reopen = page.getByRole("button", { name: button });
      await reopen.waitFor();
      assert.deepEqual(await geometry(), before, control + " moved the page");
      await reopen.click();
      await controls.waitFor();
      await step("welcome").waitFor();
    }
  }
});
test("dragged window passes behind the left panel and the bottom hint", async (t) => {
  const { page, frame, step } = await visit(t, false, { platform: "Win32" });
  await step("welcome").waitFor();
  const title = await frame.locator('[data-slot="app-header"]').boundingBox();
  const x = title.x + title.width * 0.15;
  const y = title.y + title.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 310, y + 100, { steps: 10 });
  await page.waitForFunction(
    () => document.querySelector("[data-demo-window]").getBoundingClientRect().left < 270,
  );
  const layers = await page.evaluate(() => {
    const app = document.querySelector("[data-demo-window]").getBoundingClientRect();
    return ["[data-site-panel]", 'section[aria-label="Interactive demo"]'].map(
      (selector) => {
        const el = document.querySelector(selector);
        const rect = el.getBoundingClientRect();
        const left = Math.max(app.left, rect.left),
          right = Math.min(app.right, rect.right);
        const top = Math.max(app.top, rect.top),
          bottom = Math.min(app.bottom, rect.bottom);
        return (
          left < right &&
          top < bottom &&
          el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
        );
      },
    );
  });
  await page.mouse.up();
  assert.deepEqual(layers, [true, true]);
});
