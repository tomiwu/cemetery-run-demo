import { expect, test, type Page } from "@playwright/test";

const state = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => window.__game?.state());

/** Skip the intro, wait for the models, then tap to start. */
async function startGame(page: Page): Promise<void> {
  await page.goto("?test=1&hold=0.4");
  await expect.poll(() => state(page), { timeout: 30_000 }).toBe("intro");
  await page.mouse.click(40, 80);
  await expect.poll(() => state(page), { timeout: 30_000 }).toBe("ready");
  await page.mouse.click(40, 80);
  await expect.poll(() => state(page), { timeout: 30_000 }).toBe("playing");
  await expect
    .poll(() => page.evaluate(() => window.__game?.gameLoaded()), {
      timeout: 60_000,
    })
    .toBe(true);
}

const powerUp = (page: Page) =>
  page.evaluate(() => window.__game?.powerUp() ?? null);
const score = (page: Page): Promise<number> =>
  page.evaluate(() => window.__game?.score() ?? -1);

function problemsOf(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => {
    problems.push(`page: ${error.message}`);
  });
  return problems;
}

test("a box shows, a drag through it gives the flame, and the flame pops zombies without contact", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const problems = problemsOf(page);
  await startGame(page);
  // Only a drag and `advance` move the logic in this test, so the state is known.
  await page.evaluate(() => {
    window.__game?.holdLogic(true);
  });
  expect(await powerUp(page)).toBeNull();
  await expect(page.locator(".hud-powerup")).toBeHidden();

  // A "?" box 4 m in front of the hearse, still in the game scene.
  await page.evaluate(() => {
    window.__game?.placeBoxAhead("flame");
  });
  await page.waitForTimeout(600);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-powerup-box.png`,
  });

  // A 1 s drag forward drives through the box.
  await page.evaluate(() => {
    window.__game?.holdLogic(false);
  });
  const size = page.viewportSize();
  const cx = (size?.width ?? 400) / 2;
  const cy = (size?.height ?? 800) * 0.75;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy - 120, { steps: 6 });
  await page.waitForTimeout(1000);
  await expect
    .poll(async () => (await powerUp(page))?.type, { timeout: 60_000 })
    .toBe("flame");
  await page.mouse.up();
  await page.evaluate(() => {
    window.__game?.holdLogic(true);
  });

  // The HUD icon shows with the name and a ring.
  const icon = page.locator(".hud-powerup");
  await expect(icon).toBeVisible();
  await expect(icon).toHaveAttribute("data-type", "flame");
  await expect(icon.locator(".powerup-flame")).toBeVisible();
  await expect(icon.locator(".powerup-boost")).toBeHidden();
  await expect(icon.locator(".powerup-name")).toHaveText("Flames");

  // Stop the hearse, then put zombies in front: the flame pops them (+1 each), no contact.
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) {
      return;
    }
    const h = game.hearse();
    game.placeHearse(h.x, h.z, h.heading, 0);
  });
  const before = await score(page);
  await page.evaluate(() => {
    window.__game?.placeZombieAhead();
    window.__game?.advance(0.1);
  });
  expect(await score(page)).toBeGreaterThanOrEqual(before + 1);
  const left = (await powerUp(page))?.secondsLeft ?? 0;
  expect(left).toBeGreaterThan(0);
  expect(left).toBeLessThan(4);

  // The flame cone and its light show. Zombies that pop in the cone give the screenshot its pop.
  await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) {
      return;
    }
    const h = game.hearse();
    for (const side of [-0.6, 0, 0.7]) {
      const x = h.x + Math.sin(h.heading) * 4.5 + Math.cos(h.heading) * side;
      const z = h.z + Math.cos(h.heading) * 4.5 - Math.sin(h.heading) * side;
      game.placeZombieAt(x, z);
    }
    game.advance(0.05);
  });
  await page.waitForTimeout(180);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-flame.png`,
  });

  // Draw calls stay low with 3 boxes and an active flame.
  const calls = await page.evaluate(() => window.__game?.drawCalls());
  expect(calls).toBeGreaterThan(0);
  expect(calls).toBeLessThanOrEqual(120);

  // The power-up ends after its time and the HUD icon goes away.
  await page.evaluate(() => {
    window.__game?.advance(4.2);
  });
  expect(await powerUp(page)).toBeNull();
  await expect(icon).toBeHidden();
  expect(problems).toEqual([]);
});

test("a boost raises the top speed and shows its icon", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = problemsOf(page);
  await startGame(page);
  await page.evaluate(() => {
    window.__game?.holdLogic(true);
    window.__game?.placeBoxAhead("boost");
    window.__game?.advance(1.5, { x: 0, y: 1 });
  });
  expect((await powerUp(page))?.type).toBe("boost");
  const icon = page.locator(".hud-powerup");
  await expect(icon).toBeVisible();
  await expect(icon).toHaveAttribute("data-type", "boost");
  await expect(icon.locator(".powerup-boost")).toBeVisible();
  // Full speed with the boost: 14 m/s, 40 % over the normal 10 m/s. A wall may slow it, so check the peak.
  const peak = await page.evaluate(() => {
    const game = window.__game;
    if (game === undefined) {
      return 0;
    }
    game.placeHearse(0, 30, Math.PI, 0);
    let best = 0;
    for (let i = 0; i < 20; i += 1) {
      best = Math.max(best, game.advance(0.1, { x: 0, y: 1 }).speed);
    }
    return best;
  });
  expect(peak).toBeGreaterThan(10.5);
  expect(peak).toBeLessThanOrEqual(14.01);
  await page.waitForTimeout(300);
  expect(problems).toEqual([]);
});
