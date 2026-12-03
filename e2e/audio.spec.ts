import { expect, test, type Page } from "@playwright/test";

const state = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => window.__game?.state());

const audioInfo = (page: Page) => page.evaluate(() => window.__game?.audio());

/** The mute button is in the viewport and at least 44 x 44 px. Its label says what a tap does. */
async function expectMuteButton(page: Page, label: string): Promise<void> {
  const button = page.locator(".mute-button");
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("aria-label", label);
  const box = await button.boundingBox();
  const size = page.viewportSize();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  // Top right corner.
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
    size?.width ?? 0,
  );
  expect(box?.y ?? 0).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeGreaterThan(
    (size?.width ?? 0) - 80,
  );
  expect(box?.y ?? 0).toBeLessThan(40);
}

test("the mute button shows on every screen, toggles and keeps its state; the music starts after a tap", async ({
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

  await page.goto("?test=1&hold=0.4");
  await expect.poll(() => state(page), { timeout: 30_000 }).toBe("intro");
  expect(await audioInfo(page)).toMatchObject({ unlocked: false });
  await expectMuteButton(page, "Mute");

  // A tap on the button toggles the label and does not skip the intro.
  const button = page.locator(".mute-button");
  await button.click();
  await expectMuteButton(page, "Unmute");
  expect(await state(page)).toBe("intro");
  expect(await audioInfo(page)).toMatchObject({ unlocked: true, muted: true });
  await button.click();
  await expectMuteButton(page, "Mute");
  expect(await state(page)).toBe("intro");

  // The state stays after a reload.
  await button.click();
  await page.reload();
  await expect.poll(() => state(page), { timeout: 30_000 }).toBe("intro");
  await expectMuteButton(page, "Unmute");
  expect(await audioInfo(page)).toMatchObject({ muted: true, unlocked: false });
  await button.click();
  await expectMuteButton(page, "Mute");

  // The first tap on the screen unlocks the audio, and the music starts and loops.
  await page.mouse.click(40, 200);
  await expect.poll(() => state(page), { timeout: 30_000 }).toBe("ready");
  await expect.poll(async () => (await audioInfo(page))?.unlocked).toBe(true);
  // The file is fetched and decoded after the unlock, and then it plays in a loop.
  await expect
    .poll(async () => (await audioInfo(page))?.musicPlaying, {
      timeout: 30_000,
    })
    .toBe(true);
  await expectMuteButton(page, "Mute");
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-audio-ready.png`,
  });

  await button.click();
  expect(await state(page)).toBe("ready");
  await button.click();
  await page.mouse.click(40, 200);
  await expect.poll(() => state(page), { timeout: 30_000 }).toBe("playing");
  await expectMuteButton(page, "Mute");
  await expect
    .poll(() => page.evaluate(() => window.__game?.gameLoaded()), {
      timeout: 60_000,
    })
    .toBe(true);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-audio-playing.png`,
  });

  // A tap on the button while playing does not steer.
  await button.click();
  await expectMuteButton(page, "Unmute");
  await button.click();
  await expectMuteButton(page, "Mute");

  // A pop plays a sound.
  const before = (await audioInfo(page))?.played ?? 0;
  await page.evaluate(() => {
    window.__game?.holdLogic(true);
    window.__game?.placeZombieAhead();
    window.__game?.advance(2, { x: 0, y: -1 });
  });
  await expect
    .poll(async () => (await audioInfo(page))?.played ?? 0)
    .toBeGreaterThan(before);

  await page.evaluate(() => {
    window.__game?.advance(61);
  });
  await expect.poll(() => state(page)).toBe("ended");
  await expectMuteButton(page, "Mute");
  await button.click();
  expect(await state(page)).toBe("ended");
  await expectMuteButton(page, "Unmute");
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-audio-ended.png`,
  });

  expect(problems).toEqual([]);
});
