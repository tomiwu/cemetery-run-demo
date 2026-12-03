import { expect, test, type Page } from "@playwright/test";

const state = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => window.__game?.state());

const level = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => window.__game?.quality());

/** Skip the intro with a tap, then tap to start. Software WebGL is slow, so wait for each state. */
async function startGame(
  page: Page,
  query = "?test=1&hold=0.4",
): Promise<void> {
  await page.goto(query);
  await expect.poll(() => state(page), { timeout: 30_000 }).toBe("intro");
  await page.mouse.click(40, 80);
  await expect.poll(() => state(page), { timeout: 30_000 }).toBe("ready");
  await page.mouse.click(40, 80);
  await expect.poll(() => state(page), { timeout: 30_000 }).toBe("playing");
  await expect
    .poll(() => page.evaluate(() => window.__game?.gameLoaded()), {
      timeout: 30_000,
    })
    .toBe(true);
}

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

test("a slow frame rate lowers the quality level within 3 s", async ({
  page,
}) => {
  const problems = problemsOf(page);
  await startGame(page);
  const before = await level(page);
  expect(["high", "medium"]).toContain(before);
  // The real frame rate does not count in test mode: the level stays.
  await page.waitForTimeout(2500);
  expect(await level(page)).toBe(before);
  await page.evaluate(() => window.__game?.simulateFps(30));
  await expect
    .poll(() => level(page), { timeout: 3000, intervals: [100] })
    .not.toBe(before);
  const after = await level(page);
  expect(["medium", "low"]).toContain(after);
  // The game keeps drawing after the change.
  const frames = await page.evaluate(() => window.__game?.frames() ?? 0);
  await expect
    .poll(() => page.evaluate(() => window.__game?.frames() ?? 0))
    .toBeGreaterThan(frames);
  expect(problems).toEqual([]);
});

test("the level goes down to low, then stays low at a fast frame rate after 2 drops", async ({
  page,
}, testInfo) => {
  // Software WebGL can be slow to give a frame for the screenshot: the test limit must be longer than the screenshot limit.
  test.setTimeout(120_000);
  const problems = problemsOf(page);
  await startGame(page);
  await page.evaluate(() => window.__game?.simulateFps(20));
  await expect
    .poll(() => level(page), { timeout: 15_000, intervals: [100] })
    .toBe("low");
  // The low level keeps the look: only 2 real point lights stay on.
  await page.waitForTimeout(500);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-quality-low.png`,
    timeout: 60_000,
  });
  const calls = await page.evaluate(() => window.__game?.drawCalls() ?? 0);
  expect(calls).toBeGreaterThan(0);
  expect(calls).toBeLessThanOrEqual(120);
  await page.evaluate(() => window.__game?.simulateFps(60));
  await page.waitForTimeout(1500);
  expect(await level(page)).toBe("low");
  expect(problems).toEqual([]);
});

test("the draw calls and the triangles stay inside the budget", async ({
  page,
}) => {
  const problems = problemsOf(page);
  await startGame(page);
  await page.waitForTimeout(800);
  const calls = await page.evaluate(() => window.__game?.drawCalls() ?? 0);
  const triangles = await page.evaluate(() => window.__game?.triangles() ?? 0);
  console.info(
    `budget: ${String(calls)} draw calls, ${String(triangles)} triangles`,
  );
  expect(calls).toBeGreaterThan(0);
  expect(calls).toBeLessThanOrEqual(120);
  expect(triangles).toBeGreaterThan(0);
  expect(triangles).toBeLessThanOrEqual(150_000);
  expect(problems).toEqual([]);
});

test("the debug overlay shows fps, level, draw calls and triangles", async ({
  page,
}, testInfo) => {
  const problems = problemsOf(page);
  await startGame(page, "?test=1&debug=1&hold=0.4");
  const overlay = page.getByTestId("debug-overlay");
  await expect(overlay).toContainText("fps:");
  await expect(overlay).toContainText("level:");
  await expect(overlay).toContainText(/draw calls: [1-9]/);
  await expect(overlay).toContainText(/triangles: [1-9]/);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-debug.png`,
  });
  expect(problems).toEqual([]);
});

test("the page without ?debug=1 has no overlay", async ({ page }) => {
  await startGame(page);
  await expect(page.getByTestId("debug-overlay")).toHaveCount(0);
});

test("the render loop stops while the page is hidden and goes on when it is visible", async ({
  page,
}) => {
  const problems = problemsOf(page);
  await startGame(page);
  const frames = (): Promise<number> =>
    page.evaluate(() => window.__game?.frames() ?? 0);
  const setHidden = (hidden: boolean): Promise<void> =>
    page.evaluate((value) => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => value,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);

  await setHidden(true);
  // One frame can be in flight when the page is hidden.
  await page.waitForTimeout(500);
  const stopped = await frames();
  await page.waitForTimeout(1000);
  expect(await frames()).toBe(stopped);

  await setHidden(false);
  await expect.poll(frames).toBeGreaterThan(stopped);
  expect(problems).toEqual([]);
});
