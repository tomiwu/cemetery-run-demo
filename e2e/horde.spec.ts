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

test("the horde: at least 10 zombies walk, the wave banner shows, draw calls stay low", async ({
  page,
}, testInfo) => {
  test.setTimeout(300_000);
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => {
    problems.push(`page: ${error.message}`);
  });

  await startGame(page);
  // The logic stands still, so that the test controls the game time.
  await page.evaluate(() => {
    window.__game?.holdLogic(true);
    window.__game?.advance(5);
  });
  const walking = await page.evaluate(
    () =>
      window.__game?.zombies().filter((zombie) => zombie.state === "walking")
        .length ?? 0,
  );
  expect(walking).toBeGreaterThanOrEqual(10);
  // The hearse stands on the main road between the grave fields. The near zombies walk to it.
  await page.evaluate(() => {
    window.__game?.placeHearse(0, 4, Math.PI, 0);
    window.__game?.advance(3.5);
  });
  await page.waitForTimeout(800);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-horde.png`,
  });

  // Wave 2 starts at 10 s: the banner shows, then it goes away.
  await page.evaluate(() => {
    window.__game?.advance(5.2);
  });
  const banner = page.locator(".hud-wave");
  await expect(banner).toHaveText("Wave 2");
  await expect
    .poll(() => banner.evaluate((node) => getComputedStyle(node).opacity))
    .toBe("0");

  // 30 zombies (the cap) cost few draw calls: the zombies are instanced.
  await page.evaluate(() => {
    window.__game?.advance(40);
  });
  await page.waitForTimeout(800);
  const count = await page.evaluate(() => window.__game?.zombies().length ?? 0);
  expect(count).toBeGreaterThanOrEqual(26);
  const calls = await page.evaluate(() => window.__game?.drawCalls());
  expect(calls).toBeGreaterThan(0);
  expect(calls).toBeLessThanOrEqual(120);
  expect(problems).toEqual([]);
});
