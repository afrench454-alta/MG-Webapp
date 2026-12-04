import { test, expect } from "@playwright/test";

test.describe("Mow & Glow Console - Mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
  });

  test("uses a phone shell with dock navigation", async ({ page }) => {
    await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Quick navigation" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Jobs", exact: true })).toBeVisible();

    const dock = page.getByRole("navigation", { name: "Quick navigation" });
    await expect(dock.getByRole("button")).toHaveText(["Today", "Jobs", "More"]);

    await dock.getByRole("button", { name: "Jobs" }).click();
    await expect(page.getByRole("heading", { name: "Jobs", exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: "Filter jobs by date" })).toBeVisible();
    await expect(page).toHaveURL(/[?&]view=jobs/);
    await page.reload();
    await expect(page.getByRole("group", { name: "Filter jobs by date" })).toBeVisible();

    await dock.getByRole("button", { name: "More" }).click();
    await page.getByRole("button", { name: "Quotes", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Quotes" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("group", { name: "Filter jobs by date" })).toBeVisible();
  });

  test("does not horizontally overflow the iPhone 12 Pro viewport", async ({ page }) => {
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      mainMargin: getComputedStyle(document.querySelector(".app-main")!).marginLeft,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
    expect(metrics.mainMargin).toBe("0px");
  });

  test("shows and bookmarks a populated phone job in every status", async ({ page }) => {
    await page.goto("/?demo=populated&view=jobs");
    const list = page.getByRole("region", { name: "Jobs list" });
    for (const [filter, statuses] of [
      ["Today", ["in progress", "on hold", "regular mow"]],
      ["Upcoming", ["scheduled"]],
      ["Unscheduled", ["unscheduled"]],
      ["History", ["completed", "cancelled"]],
    ] as const) {
      await page.getByRole("group", { name: "Filter jobs by date" }).getByRole("button", { name: new RegExp(filter) }).click();
      if (filter !== "Upcoming") await expect(list.getByRole("article")).toHaveCount(statuses.length);
      for (const status of statuses) await expect(list.getByText(status === "regular mow" ? "Demo regular mow" : `Demo ${status} customer`, { exact: true })).toBeVisible();
      if (filter === "Upcoming") await expect(list.getByText("Demo regular mow", { exact: true }).first()).toBeVisible();
    }
    await list.getByRole("button", { name: /^Lawn Mowing Cancelled Demo cancelled customer/ }).click();
    await expect(page).toHaveURL(/[?&]record=demo-job-cancelled/);
    await page.reload();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
});

test("keeps mobile header controls on one row at the iPhone 12 mini width", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?demo=populated");
  const nav = page.getByRole("button", { name: "Open navigation" });
  const alerts = page.getByRole("button", { name: "Operational alerts" });
  await expect(nav).toBeVisible();
  await expect(alerts).toBeVisible();
  const rows = await Promise.all([nav.boundingBox(), alerts.boundingBox()]);
  expect(Math.abs(rows[0]!.y + rows[0]!.height / 2 - rows[1]!.y - rows[1]!.height / 2)).toBeLessThan(4);
  await expect(page.getByRole("button", { name: "Quick Create", exact: true })).toBeVisible();
  const identity = page.locator(".top-command-bar__identity strong");
  expect(await identity.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await expect(page.locator("#console-sidebar")).toHaveCSS("box-shadow", "none");
});

test("records a synthetic payment where the browser only exposes getRandomValues", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(crypto, "randomUUID", { value: undefined }));
  await page.goto("/?demo=populated&view=invoices");
  const row = page.getByRole("article").filter({ has: page.getByRole("button", { name: "Review draft" }) });
  await row.getByRole("button", { name: "Review draft" }).click();
  await page.getByRole("button", { name: "Issue", exact: true }).click();
  await expect(page.getByText("Invoice issued.")).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page.getByRole("button", { name: "Record payment", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount (AUD)").fill("10");
  await dialog.getByLabel("Payment method").selectOption("cash");
  await dialog.getByRole("button", { name: "Record payment", exact: true }).click();
  await expect(page.getByText("Payment recorded.")).toBeVisible();
});

test("shows one keyboard-focusable primary action for an assigned visit at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?demo=field&view=jobs");
  const list = page.getByRole("region", { name: "Jobs list" });
  await expect(page.getByLabel("Assigned to")).toHaveValue("mine");
  const visit = list.getByRole("article").filter({ hasText: "Demo regular mow" });
  const complete = visit.getByRole("button", { name: "Complete job", exact: true });
  await expect(complete).toBeVisible();
  expect((await complete.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await complete.focus();
  await expect(complete).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Job completed" })).toContainText("Next visit booked");
  await page.getByRole("group", { name: "Filter jobs by date" }).getByRole("button", { name: /History/ }).click();
  await expect(visit).toBeVisible();
});

test("opens the office invoice for the demo visit completed in field mode in the same tab", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?demo=field&view=jobs");
  const job = page.getByRole("region", { name: "Jobs list" }).getByRole("article").filter({ hasText: "Demo regular mow" });
  await job.getByRole("button", { name: "Complete job", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Job completed" })).toBeVisible();
  await page.goto("/?demo=populated&view=jobs");
  const history = page.getByRole("button", { name: /History/ });
  await history.click();
  await job.getByRole("button", { name: "Create invoice", exact: true }).click({ timeout: 4500 });
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Scope of work")).toHaveValue("Fortnightly front lawn mow and edge trim.");
  await dialog.getByLabel("Item 1 unit price").fill("90");
  await dialog.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText("Invoice saved as draft.")).toBeVisible();
  await page.goto("/?demo=populated&view=jobs");
  await history.click();
  await job.getByRole("button", { name: "Open invoice", exact: true }).click();
  await expect(dialog.getByText("$90.00", { exact: true }).first()).toBeVisible();
});
