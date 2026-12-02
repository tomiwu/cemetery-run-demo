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

interface DeliveryInfo {
  coffin: "atChapel" | "inHearse";
  targetGraveId: number | null;
  target: { x: number; z: number } | null;
  pickup: { x: number; z: number };
  deliveries: number;
}

const delivery = (page: Page): Promise<DeliveryInfo> =>
  page.evaluate(() => {
    const info = window.__game?.delivery();
    if (!info) {
      throw new Error("The test hook is missing.");
    }
    return info;
  });

/** Put the hearse at a place, heading north, and let the logic run for `seconds`. */
function stand(
  page: Page,
  x: number,
  z: number,
  seconds: number,
): Promise<void> {
  return page.evaluate(
    ({ x, z, seconds }) => {
      window.__game?.placeHearse(x, z, Math.PI, 0);
      window.__game?.advance(seconds);
    },
    { x, z, seconds },
  );
}

/** The edge arrow: goal, visibility and the angle (0 = up, clockwise) from its CSS transform. */
const arrow = (
  page: Page,
): Promise<{ goal: string | undefined; visible: boolean; angle: number }> =>
  page.evaluate(() => {
    const element = document.querySelector<HTMLElement>(".edge-arrow");
    if (!element) {
      return { goal: undefined, visible: false, angle: 0 };
    }
    const matrix = new DOMMatrix(getComputedStyle(element).transform);
    return {
      goal: element.dataset["goal"],
      visible: !element.hidden,
      angle: Math.atan2(matrix.b, matrix.a),
    };
  });

/** The screen angle (0 = up, clockwise) from the hearse to a place, as the camera shows it. */
const screenAngle = (
  page: Page,
  from: { x: number; z: number },
  to: { x: number; z: number },
): Promise<number> =>
  page.evaluate(
    ({ from, to }) => {
      const game = window.__game;
      if (!game) {
        throw new Error("The test hook is missing.");
      }
      const a = game.screenPoint(from.x, from.z);
      const b = game.screenPoint(to.x, to.z);
      return Math.atan2(b.x - a.x, -(b.y - a.y));
    },
    { from, to },
  );

/** The difference of two angles in radians, 0..PI. */
function angleGap(a: number, b: number): number {
  const turn = Math.abs(a - b) % (2 * Math.PI);
  return Math.min(turn, 2 * Math.PI - turn);
}

test("pickup, dug grave, delivery, new target and +5 score", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const problems = problemsOf(page);
  await startGame(page);
  // Only `advance` moves the logic, so the screenshots show a known state.
  await page.evaluate(() => {
    window.__game?.holdLogic(true);
  });

  const start = await delivery(page);
  expect(start.coffin).toBe("atChapel");
  expect(start.deliveries).toBe(0);
  expect(start.target).not.toBeNull();
  await expect(page.locator(".hud-time")).toHaveText(/^[01]:\d\d$/);
  await expect(page.locator(".hud-coffin")).toHaveAttribute(
    "data-state",
    "atChapel",
  );

  // Pickup: the hearse stays slowly in the zone in front of the chapel door.
  await stand(page, start.pickup.x, start.pickup.z, 0.3);
  // The coffin waits on the trestle and the ring fills. The goal is on screen: no edge arrow.
  await expect(page.locator(".edge-arrow")).toBeHidden();
  await page.waitForTimeout(250);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-pickup.png`,
  });
  await stand(page, start.pickup.x, start.pickup.z, 1);
  const loaded = await delivery(page);
  expect(loaded.coffin).toBe("inHearse");
  expect(loaded.targetGraveId).toBe(start.targetGraveId);
  await expect(page.locator(".hud-coffin")).toHaveAttribute(
    "data-state",
    "inHearse",
  );

  // Delivery: 2.2 m west of the dug grave (inside the zone, outside the grave).
  const target = loaded.target;
  if (target === null) {
    throw new Error("No target grave.");
  }
  await stand(page, target.x - 2.2, target.z, 0.3);
  await page.waitForTimeout(250);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-dug-grave.png`,
  });
  await stand(page, target.x - 2.2, target.z, 1);
  const done = await delivery(page);
  expect(done.deliveries).toBe(1);
  expect(done.coffin).toBe("atChapel");
  expect(done.targetGraveId).not.toBe(loaded.targetGraveId);
  expect(done.target).not.toBeNull();
  expect(await page.evaluate(() => window.__game?.score())).toBe(5);
  await expect(page.locator(".hud-score")).toHaveText("Score 5");
  await expect(page.locator(".hud-coffin")).toHaveAttribute(
    "data-state",
    "atChapel",
  );
  // The lowering effect runs for about 1 s of game time. Take the frame that follows.
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-delivered.png`,
  });
  expect(problems).toEqual([]);
});

test("the edge arrow points to the chapel without a coffin and to the dug grave with one", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const problems = problemsOf(page);
  await startGame(page);

  // The hearse starts at the gate: the chapel is far to the north, off screen.
  const first = await delivery(page);
  const gate = await page.evaluate(() => {
    const hearse = window.__game?.hearse();
    return { x: hearse?.x ?? 0, z: hearse?.z ?? 0 };
  });
  await expect.poll(() => arrow(page).then((item) => item.goal)).toBe("chapel");
  await expect.poll(() => arrow(page).then((item) => item.visible)).toBe(true);
  expect(
    angleGap(
      (await arrow(page)).angle,
      await screenAngle(page, gate, first.pickup),
    ),
  ).toBeLessThan(0.15);

  /** Stand on the other side of the cemetery, 26 m to the side of a place: it is off screen. */
  const farFrom = (place: { x: number; z: number }) => ({
    x: place.x > 0 ? -26 : 26,
    z: place.z,
  });
  const pointsTo = async (
    goal: string,
    from: { x: number; z: number },
    to: { x: number; z: number },
  ): Promise<void> => {
    await expect.poll(() => arrow(page).then((item) => item.goal)).toBe(goal);
    // The page draws the next frame some time after the move: wait for the arrow to follow.
    await expect
      .poll(async () => {
        const item = await arrow(page);
        return item.visible
          ? angleGap(item.angle, await screenAngle(page, from, to))
          : Infinity;
      })
      .toBeLessThan(0.15);
  };

  // No coffin: the arrow points to the chapel (the pickup zone).
  const away = farFrom(first.pickup);
  await stand(page, away.x, away.z, 0.1);
  await pointsTo("chapel", away, first.pickup);

  // A coffin in the hearse: the arrow points to the dug grave.
  await stand(page, first.pickup.x, first.pickup.z, 1);
  const loaded = await delivery(page);
  expect(loaded.coffin).toBe("inHearse");
  if (loaded.target === null) {
    throw new Error("No target grave.");
  }
  const farAway = farFrom(loaded.target);
  await stand(page, farAway.x, farAway.z, 0.1);
  await pointsTo("grave", farAway, loaded.target);
  expect(problems).toEqual([]);
});

test("after 60 s the end screen shows the result and Play again starts a new round", async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000);
  const problems = problemsOf(page);
  await startGame(page);

  // One delivery first, so that the result is not empty.
  const start = await delivery(page);
  await stand(page, start.pickup.x, start.pickup.z, 1);
  const loaded = await delivery(page);
  if (loaded.target === null) {
    throw new Error("No target grave.");
  }
  await stand(page, loaded.target.x - 2.2, loaded.target.z, 1);
  expect((await delivery(page)).deliveries).toBe(1);

  await page.evaluate(() => {
    window.__game?.advance(61);
  });
  await expect.poll(() => state(page)).toBe("ended");
  const end = page.locator(".screen-end");
  await expect(end).toBeVisible();
  await expect(end.locator(".end-title")).toHaveText("Night is over");
  await expect(end.locator(".end-deliveries")).toHaveText("Deliveries 1");
  await expect(end.locator(".end-popped")).toHaveText(/^Zombies popped \d+$/);
  // The hearse stood still for 61 s: zombies may have climbed in and cost a coffin. So the total
  // is the score of the game, and it is never below 0.
  const finalScore = await page.evaluate(() => window.__game?.score() ?? -1);
  expect(finalScore).toBeGreaterThanOrEqual(0);
  await expect(end.locator(".end-total")).toHaveText(
    `Total ${String(finalScore)}`,
  );
  await expect(end.locator(".play-again")).toHaveText("Play again");
  // No discount code anywhere (PRD D5).
  await expect(end).not.toContainText(/code|discount/i);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `test-results/screens/${testInfo.project.name}-end.png`,
  });

  // The logic is over: more time changes nothing.
  const scoreAtEnd = await page.evaluate(() => window.__game?.score());
  await page.evaluate(() => {
    window.__game?.advance(5);
  });
  expect(await page.evaluate(() => window.__game?.score())).toBe(scoreAtEnd);

  await end.locator(".play-again").click();
  await expect.poll(() => state(page)).toBe("playing");
  expect(
    await page.evaluate(() => window.__game?.timeLeft() ?? 0),
  ).toBeGreaterThan(55);
  const fresh = await delivery(page);
  expect(fresh.deliveries).toBe(0);
  expect(fresh.coffin).toBe("atChapel");
  await expect(page.locator(".hud-score")).toHaveText("Score 0");
  await expect(page.locator(".screen-end")).toHaveCount(0);
  expect(problems).toEqual([]);
});
