import {
  devices,
  expect,
  test,
  type BrowserContextOptions,
  type Page,
} from "@playwright/test";

/**
 * Phone gallery: one screenshot of each of five screens on each device. The Chromium engine
 * draws all of them (the iPhone and iPad profiles only set the viewport, the touch input and
 * the user agent). Files: `test-results/gallery/<device>-<screen>.png`.
 */

const INTRO_SECONDS = 6;
const INTRO_SHOT_AT_SECONDS = 2;

interface Device {
  /** Part of the file name. */
  slug: string;
  /** The context options. */
  options: BrowserContextOptions;
}

/** A Playwright device profile for the Chromium engine. */
function profile(name: string): BrowserContextOptions {
  const options: BrowserContextOptions = { ...devices[name] };
  // `defaultBrowserType` is not allowed in a context option.
  delete (options as { defaultBrowserType?: string }).defaultBrowserType;
  return options;
}

const DEVICES: Device[] = [
  { slug: "pixel7", options: profile("Pixel 7") },
  { slug: "iphone14", options: profile("iPhone 14") },
  { slug: "iphone-se", options: profile("iPhone SE (3rd gen)") },
  { slug: "galaxy-s9plus", options: profile("Galaxy S9+") },
  { slug: "ipad-mini", options: profile("iPad Mini") },
  { slug: "desktop", options: { viewport: { width: 1280, height: 800 } } },
  { slug: "iphone14-landscape", options: profile("iPhone 14 landscape") },
];

const state = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => window.__game?.state());

const score = (page: Page): Promise<number> =>
  page.evaluate(() => window.__game?.score() ?? -1);

interface Box {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The boxes of the HUD elements that show now, and of the mute button when the page has one. */
function hudBoxes(page: Page): Promise<{ hud: Box[]; mute: Box | null }> {
  return page.evaluate(() => {
    const boxOf = (node: Element): Box => {
      const rect = node.getBoundingClientRect();
      return {
        name: node.className,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      };
    };
    const shows = (node: Element): boolean => {
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return (
        !(node as HTMLElement).hidden &&
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity) > 0 &&
        rect.width > 0 &&
        rect.height > 0
      );
    };
    const hud = Array.from(document.querySelectorAll(".hud > *"))
      .filter(shows)
      .map(boxOf);
    const mute = document.querySelector(".mute-button");
    return { hud, mute: mute === null ? null : boxOf(mute) };
  });
}

/** Every HUD element is inside the viewport, and the mute button is a 44 px touch target. */
async function checkHud(page: Page): Promise<void> {
  const size = page.viewportSize();
  if (size === null) {
    throw new Error("No viewport.");
  }
  const { hud, mute } = await hudBoxes(page);
  expect(hud.length).toBeGreaterThan(0);
  const inside = (box: Box): boolean =>
    box.x >= -0.5 &&
    box.y >= -0.5 &&
    box.x + box.width <= size.width + 0.5 &&
    box.y + box.height <= size.height + 0.5;
  expect(hud.filter((box) => !inside(box))).toEqual([]);
  // No two HUD boxes cross each other.
  const crossing: string[] = [];
  hud.forEach((a, index) => {
    hud.slice(index + 1).forEach((b) => {
      const crosses =
        a.x < b.x + b.width - 0.5 &&
        b.x < a.x + a.width - 0.5 &&
        a.y < b.y + b.height - 0.5 &&
        b.y < a.y + a.height - 0.5;
      if (crosses) {
        crossing.push(`${a.name} / ${b.name}`);
      }
    });
  });
  expect(crossing).toEqual([]);
  // The mute button comes with the audio issue. Once it is in the page, it must be big enough.
  if (mute !== null) {
    expect(inside(mute)).toBe(true);
    expect(mute.width).toBeGreaterThanOrEqual(44);
    expect(mute.height).toBeGreaterThanOrEqual(44);
  }
}

for (const device of DEVICES) {
  test(`gallery: ${device.slug}`, async ({ browser }) => {
    test.setTimeout(240_000);
    const context = await browser.newContext(device.options);
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") {
        problems.push(`console: ${message.text()}`);
      }
    });
    page.on("pageerror", (error) => {
      problems.push(`page: ${error.message}`);
    });
    const shot = (screen: string): Promise<Buffer> =>
      page.screenshot({
        path: `test-results/gallery/${device.slug}-${screen}.png`,
      });
    const size = page.viewportSize() ?? { width: 400, height: 800 };
    const cx = size.width / 2;
    const cy = size.height * 0.75;
    const dragUp = async (): Promise<void> => {
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx, cy - Math.min(140, size.height * 0.25), {
        steps: 6,
      });
    };

    // Intro, held at 2 s. Software WebGL is slow: a held intro cannot race the tap.
    await page.goto(
      `?test=1&hold=${String(INTRO_SHOT_AT_SECONDS / INTRO_SECONDS)}`,
    );
    await expect
      .poll(() => page.evaluate(() => window.__game !== undefined), {
        timeout: 60_000,
      })
      .toBe(true);
    await expect.poll(() => state(page), { timeout: 30_000 }).toBe("intro");
    await expect
      .poll(() => page.evaluate(() => window.__game?.introProgress()), {
        timeout: 60_000,
      })
      .toBeCloseTo(INTRO_SHOT_AT_SECONDS / INTRO_SECONDS, 2);
    await page.waitForTimeout(300);
    await shot("intro");

    // Ready: "Tap to start".
    await page.mouse.click(10, 10);
    await expect.poll(() => state(page), { timeout: 30_000 }).toBe("ready");
    await expect(page.getByText("Tap to start")).toBeVisible();
    await page.waitForTimeout(300);
    await shot("ready");

    // Playing: wait for the models, then drive for 2 s and shoot while the finger is down.
    await page.mouse.click(10, 10);
    await expect.poll(() => state(page), { timeout: 30_000 }).toBe("playing");
    await expect
      .poll(() => page.evaluate(() => window.__game?.gameLoaded()), {
        timeout: 90_000,
      })
      .toBe(true);
    await dragUp();
    await page.waitForTimeout(2000);
    await checkHud(page);
    await shot("playing");
    await page.mouse.up();

    // Pop: only `advance` moves the logic, so the zombie in front of the hearse pops in a
    // known place. The effect lasts 0.7 s of game time: shoot just after the hit.
    await page.evaluate(() => {
      window.__game?.holdLogic(true);
      window.__game?.placeZombieAhead();
    });
    const before = await score(page);
    for (let i = 0; i < 30 && (await score(page)) === before; i += 1) {
      await page.evaluate(() => {
        window.__game?.advance(0.1, { x: 0, y: -1 });
      });
    }
    expect(await score(page)).toBeGreaterThan(before);
    await page.waitForTimeout(150);
    await checkHud(page);
    await shot("pop");

    // End: the round time runs out.
    await page.evaluate(() => {
      window.__game?.advance(61);
    });
    await expect.poll(() => state(page)).toBe("ended");
    await expect(page.locator(".screen-end")).toBeVisible();
    await page.waitForTimeout(300);
    await shot("end");

    expect(problems).toEqual([]);
    await context.close();
  });
}
