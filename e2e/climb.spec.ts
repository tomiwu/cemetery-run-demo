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

const inside = (page: Page): Promise<number> =>
  page.evaluate(() => window.__game?.inside() ?? -1);
const score = (page: Page): Promise<number> =>
  page.evaluate(() => window.__game?.score() ?? -1);

test("zombies climb into a slow hearse and the speed shakes them off", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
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
  // Only `advance` moves the logic, so the state is known.
  await page.evaluate(() => {
    window.__game?.holdLogic(true);
  });
  await expect(page.locator(".hud-inside .inside-slot")).toHaveCount(3);
  expect(await inside(page)).toBe(0);

  // A still hearse, a zombie 1.5 m away: after 1 s the zombie is inside.
  // The hearse looks east. A tree stands 6 m ahead of it (map seed 5).
  await page.evaluate(() => {
    window.__game?.placeHearse(19, 20, Math.PI / 2, 0);
    window.__game?.placeZombieAt(19, 21.5);
    window.__game?.advance(1);
  });
  expect(await inside(page)).toBe(1);
  const scoreBefore = await score(page);
  await expect(
    page.locator('.hud-inside .inside-slot[data-state="filled"]'),
  ).toHaveCount(1);

  // Full speed into the tree: the hard hit throws the zombie out and it pops (+1).
  await page.evaluate(() => {
    window.__game?.advance(2, { x: 1, y: 0 });
  });
  expect(await inside(page)).toBe(0);
  expect(await score(page)).toBeGreaterThanOrEqual(scoreBefore + 1);
  await expect(
    page.locator('.hud-inside .inside-slot[data-state="filled"]'),
  ).toHaveCount(0);

  // Two zombies inside: the heads show in the windows and the counter blinks.
  await page.evaluate(() => {
    window.__game?.placeHearse(10, 20, Math.PI / 2, 0);
    window.__game?.placeZombieAt(10, 21.5);
    window.__game?.placeZombieAt(10, 18.5);
    window.__game?.advance(1);
  });
  expect(await inside(page)).toBe(2);
  await expect(page.locator(".hud-inside")).toHaveClass(/blink/);
  // Let the climb figures finish their slide.
  await page.waitForTimeout(1500);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-zombies-inside.png`,
  });

  // A third zombie: the coffin is lost and the score does not go below 0.
  await page.evaluate(() => {
    window.__game?.placeZombieAt(11.5, 20);
    window.__game?.advance(1);
  });
  expect(await inside(page)).toBe(0);
  expect(await score(page)).toBeGreaterThanOrEqual(0);
  expect(problems).toEqual([]);
});
