import { expect, test, type Page } from "@playwright/test";

const state = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => window.__game?.state());

const zombies = (
  page: Page,
): Promise<{ id: number; x: number; z: number; state: string }[]> =>
  page.evaluate(() => window.__game?.zombies() ?? []);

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

test("zombies chase a near hearse and the horde stays in view of the camera", async ({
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
  // The horde is there from the start.
  expect((await zombies(page)).length).toBeGreaterThanOrEqual(10);
  expect((await zombies(page))[0]?.state).toBe("walking");

  // A zombie 4 m ahead of the standing hearse walks toward it.
  await page.evaluate(() => {
    window.__game?.holdLogic(true);
    window.__game?.placeZombieAhead();
  });
  const placed = Math.max(...(await zombies(page)).map((zombie) => zombie.id));
  const distance = async (): Promise<number> =>
    page.evaluate((id) => {
      const zombie = window.__game?.zombies().find((item) => item.id === id);
      const hearse = window.__game?.hearse();
      if (zombie === undefined || hearse === undefined) {
        return -1;
      }
      return Math.hypot(zombie.x - hearse.x, zombie.z - hearse.z);
    }, placed);
  const before = await distance();
  await page.evaluate(() => {
    window.__game?.advance(0.5);
  });
  const after = await distance();
  expect(before).toBeGreaterThan(3);
  expect(after).toBeGreaterThanOrEqual(0);
  expect(after).toBeLessThan(before - 0.2);
  await page.evaluate(() => {
    window.__game?.holdLogic(false);
  });

  // Steer the hearse next to the group, until at least 4 zombies are inside the camera frame.
  // The hearse stays about 8 m south of the group.
  let held = "";
  const hold = async (key: string): Promise<void> => {
    if (key !== held) {
      if (held !== "") {
        await page.keyboard.up(held);
      }
      if (key !== "") {
        await page.keyboard.down(key);
      }
      held = key;
    }
  };
  await expect
    .poll(
      async () => {
        const inView = await page.evaluate(
          () => window.__game?.zombiesInView() ?? 0,
        );
        if (inView >= 4) {
          await hold("");
          return inView;
        }
        const hearse = await page.evaluate(() => window.__game?.hearse());
        const group = await zombies(page);
        const meanZ =
          group.reduce((sum, zombie) => sum + zombie.z, 0) /
          Math.max(group.length, 1);
        const gap = (hearse?.z ?? 0) - meanZ;
        await hold(gap > 10 ? "ArrowUp" : gap < 6 ? "ArrowDown" : "");
        return inView;
      },
      { timeout: 150_000, intervals: [200] },
    )
    .toBeGreaterThanOrEqual(4);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-zombies.png`,
  });

  expect(problems).toEqual([]);
});
