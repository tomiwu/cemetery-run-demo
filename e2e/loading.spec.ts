import { expect, test } from "@playwright/test";

/** The loading screen shows with a bar, holds the intro until the models are in, then goes away. */
test("the loading screen shows first and the intro starts after the models are loaded", async ({
  page,
}, testInfo) => {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(`console: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => {
    problems.push(`page: ${error.message}`);
  });

  // Hold the model file back, so that the loading screen stays long enough to look at.
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/pumpkin-carved.glb", async (route) => {
    await gate;
    await route.continue();
  });

  await page.goto("?test=1");
  const loading = page.locator("#loading");
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute("role", "progressbar");
  await expect(loading.locator(".loading-label")).not.toBeEmpty();
  // The page is behind the screen: the state says "loading" and the intro does not run.
  await expect
    .poll(() => page.evaluate(() => window.__game?.state()))
    .toBe("loading");
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.__game?.introProgress())).toBe(0);
  const partial = Number(await loading.getAttribute("aria-valuenow"));
  expect(partial).toBeLessThan(100);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-loading.png`,
  });

  release();
  await expect(loading).toBeHidden({ timeout: 30_000 });
  await expect
    .poll(() => page.evaluate(() => window.__game?.state()))
    .toBe("intro");
  await expect
    .poll(() => page.evaluate(() => window.__game?.introProgress()), {
      timeout: 30_000,
    })
    .toBeGreaterThan(0);
  expect(problems).toEqual([]);
});

test("a model that fails to load does not hold the intro", async ({ page }) => {
  await page.route("**/pumpkin-carved.glb", (route) => route.abort());
  await page.goto("?test=1&hold=0.4");
  await expect(page.locator("#loading")).toBeHidden({ timeout: 30_000 });
  await expect
    .poll(() => page.evaluate(() => window.__game?.state()))
    .toBe("intro");
});

test("the end of the bar transition does not take the screen away in the middle of the fade", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.addEventListener("DOMContentLoaded", () => {
      const root = document.querySelector<HTMLElement>("#loading");
      const bar = root?.querySelector(".loading-bar");
      if (!root || !bar) {
        return;
      }
      new MutationObserver(() => {
        if (root.classList.contains("done")) {
          // The event of the bar bubbles to the screen, as it does after the real transition.
          bar.dispatchEvent(new Event("transitionend", { bubbles: true }));
          (
            window as unknown as { hiddenAfterBarEvent: boolean }
          ).hiddenAfterBarEvent = root.hasAttribute("hidden");
        }
      }).observe(root, { attributes: true, attributeFilter: ["class"] });
    });
  });
  await page.goto("?test=1&hold=0.4");
  await expect(page.locator("#loading")).toBeHidden({ timeout: 30_000 });
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { hiddenAfterBarEvent?: boolean })
          .hiddenAfterBarEvent,
    ),
  ).toBe(false);
});
