import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("signed-in invoice draft recovers from interruption and persists an issued document and receipt", async ({ page }, info) => {
  const customer = `Browser fixture ${randomUUID()}`;
  const reports = new Set<string>();
  page.on("console", (message) => {
    if (message.text().startsWith("CSP check: ")) reports.add(message.text().slice("CSP check: ".length));
  });
  await page.addInitScript(() => {
    window.addEventListener("securitypolicyviolation", (event) => {
      const resource = /^(inline|eval|data|blob)$/.test(event.blockedURI) ? event.blockedURI : "URL";
      console.info(`CSP check: ${event.effectiveDirective} ${resource} ${event.disposition}`);
    });
    window.print = () => {
      document.documentElement.dataset.printInvoked = "true";
    };
  });

  try {
    const signIn = await page.goto("/sign-in?next=%2F%3Fview%3Dinvoices");
    expect(signIn?.headers()["content-security-policy-report-only"]).toContain("form-action 'self'");
    expect(signIn?.headers()["content-security-policy"]).toBeUndefined();
    await page.getByLabel("Email", { exact: true }).fill("tenant-a-owner@example.test");
    await page.getByLabel("Password", { exact: true }).fill("MowGlowLocalTest123!");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const create = page.getByRole("button", { name: "Create Invoice", exact: true });
    await expect(create).toBeVisible();

    await create.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Add new client", exact: true }).click();
    await dialog.getByLabel("Client name").fill(customer);
    await dialog.getByLabel("Scope of work").fill("Synthetic garden maintenance");
    await dialog.getByLabel("Item 1 description").fill("Synthetic hedge trimming");
    await dialog.getByLabel("Item 1 quantity").fill("1.25");
    await dialog.getByLabel("Item 1 unit", { exact: true }).fill("hours");
    await dialog.getByLabel("Item 1 unit price").fill("160");
    await dialog.getByLabel("Issue date").fill("2026-11-18");
    await dialog.getByLabel("Due date").fill("2026-12-20");
    await dialog.getByText("Billing details and notes").click();
    await dialog.getByLabel("Internal notes").fill("Synthetic internal-only text");

    let interrupted = false;
    await page.route("**/*", (route) => {
      const request = route.request();
      if (!interrupted && request.method() === "POST" && new URL(request.url()).origin === "http://127.0.0.1:3210") {
        interrupted = true;
        return route.abort();
      }
      return route.continue();
    });
    await dialog.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect.poll(() => interrupted).toBe(true);
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog.getByLabel("Client name")).toHaveValue(customer);
    await expect(dialog.getByLabel("Due date")).toHaveValue("2026-12-20");
    await expect(dialog.getByLabel("Item 1 unit", { exact: true })).toHaveValue("hours");

    await dialog.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(page.getByText("Invoice saved as draft.")).toBeVisible();
    const list = await page.goto("/?view=invoices");
    expect(list?.headers()["content-security-policy-report-only"]).toContain("frame-ancestors 'none'");
    expect(list?.headers()["content-security-policy"]).toBeUndefined();
    const row = page.getByRole("article").filter({ hasText: customer });
    await expect(row).toHaveCount(1);
    await row.getByRole("button", { name: "Edit", exact: true }).click();
    await dialog.getByLabel("Scope of work").fill("Stale synthetic edit");
    const otherTab = await page.context().newPage();
    try {
      await otherTab.goto("/?view=invoices");
      await otherTab.getByRole("article").filter({ hasText: customer })
        .getByRole("button", { name: "Edit", exact: true }).click();
      const otherDraft = otherTab.getByRole("dialog");
      await otherDraft.getByLabel("Scope of work").fill("Current synthetic edit");
      await otherDraft.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(otherTab.getByText("Draft invoice updated.")).toBeVisible();
    } finally {
      await otherTab.close();
    }
    await dialog.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("This draft changed");
    await expect(dialog.getByLabel("Scope of work")).toHaveValue("Stale synthetic edit");
    await page.goto("/?view=invoices");
    await row.getByRole("button", { name: "Review draft", exact: true }).click();
    await expect(dialog.getByText("Current synthetic edit", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Synthetic hedge trimming", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Issue", exact: true }).click();
    await expect(page.getByText("Invoice issued.")).toBeVisible();

    await page.goto("/?view=invoices");
    await row.getByRole("button", { name: "Record payment", exact: true }).click();
    await dialog.getByLabel("Amount (AUD)").fill("75");
    await dialog.getByLabel("Payment method").selectOption("cash");
    await dialog.getByRole("button", { name: "Record payment", exact: true }).click();
    await expect(page.getByText("Payment recorded.")).toBeVisible();
    await page.goto("/?view=invoices");
    await expect(row).toContainText("Received $75.00 · Balance $125.00");
    await row.getByRole("button", { name: "View", exact: true }).click();
    await expect(dialog.getByText("Synthetic hedge trimming", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Synthetic internal-only text", { exact: true })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Save / Print PDF" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-print-invoked", "true");

    // End the browser session between opening and submitting a new draft.
    await page.goto("/?view=invoices");
    await create.click();
    await dialog.getByRole("button", { name: "Add new client", exact: true }).click();
    await dialog.getByLabel("Client name").fill("Signed-out synthetic draft");
    await dialog.getByLabel("Item 1 description").fill("Retain entered work");
    const authCookies = (await page.context().cookies()).filter((cookie) => /^sb-/.test(cookie.name));
    expect(authCookies.length).toBeGreaterThan(0);
    await page.context().clearCookies({ name: /^sb-/ });
    await dialog.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog.getByLabel("Item 1 description")).toHaveValue("Retain entered work");
    await expect(page.getByText("Invoice saved as draft.")).toHaveCount(0);
  } finally {
    await info.attach("report-only CSP events", {
      body: JSON.stringify([...reports].sort(), null, 2),
      contentType: "application/json",
    });
  }
});

test("Joseph rejects a stale next-stop approval after the same visit changes", async ({ page }) => {
  const customer = `Joseph fixture ${randomUUID()}`;
  await page.goto("/sign-in?next=%2F%3Fview%3Dschedule");
  await page.getByLabel("Email", { exact: true }).fill("tenant-a-owner@example.test");
  await page.getByLabel("Password", { exact: true }).fill("MowGlowLocalTest123!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Schedule a job", exact: true }).first().click();
  const booking = page.getByRole("dialog");
  await booking.getByRole("button", { name: "Add new client", exact: true }).click();
  await booking.getByLabel("Client name").fill(customer);
  await booking.getByLabel("Service address").fill("2 Example Way, Sample QLD");
  await booking.getByRole("combobox", { name: "Service", exact: true }).selectOption("Yard Services");
  await booking.getByLabel("Work details").fill("Synthetic Joseph visit");
  await booking.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect(page.getByText("Job scheduled.")).toBeVisible();

  await page.goto("/?view=joseph");
  await page.getByRole("button", { name: "On my way", exact: true }).click();
  const confirmation = page.getByRole("button", { name: "Confirm change", exact: true });
  await expect(confirmation).toBeVisible();

  const otherTab = await page.context().newPage();
  try {
    await otherTab.goto("/?view=jobs");
    const card = otherTab.getByRole("article").filter({ hasText: customer });
    await card.getByRole("button", { name: /Actions for/ }).click();
    await card.getByRole("button", { name: "Start", exact: true }).click();
    await expect(card.getByText("In Progress", { exact: true })).toBeVisible();
  } finally {
    await otherTab.close();
  }

  await confirmation.click();
  await expect(page.getByText("The job changed. Review a new proposal.", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Running late", exact: true }).click();
  await expect(confirmation).toBeVisible();
  await confirmation.click();
  await expect(page.getByText(/Not sent\./)).toBeVisible();
  await page.reload();
  await expect(page.locator(".joseph-brief__header").getByText("Running late", { exact: true })).toBeVisible();
});

test("an assigned technician completes a recurring visit from the phone Jobs list", async ({ page }) => {
  const { createClient } = await import("@supabase/supabase-js");
  const owner = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const login = await owner.auth.signInWithPassword({
    email: "tenant-a-owner@example.test", password: "MowGlowLocalTest123!",
  });
  expect(login.error).toBeNull();
  const company = "ce000000-0000-4000-8000-000000000001";
  const customer = `Field mow ${randomUUID()}`;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Brisbane", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date());
  const booked = await owner.rpc("schedule_work_job", { target_business_id: company, draft: {
    inlineClient: { name: customer, siteAddress: "12 Sample Road, Example QLD" },
    category: "Lawn Mowing", scope: "Trim the lawn and edges",
    scheduledStart: `${today}T09:00:00+10:00`, profileIds: ["ce000000-0000-4000-8000-000000000013"],
  } });
  expect(booked.error).toBeNull();
  const registered = await owner.rpc("update_work_job", {
    target_business_id: company, target_job_id: booked.data, target_status: "scheduled", job_notes: "",
    recurrence_frequency: "weekly", recurrence_interval: 2, change_schedule: false, new_start: null,
  });
  expect(registered.error).toBeNull();
  const appointments = () => owner.from("jobs").select("id,status,recurring_slot,scheduled_start")
    .eq("recurring_service_id", booked.data).order("recurring_slot");
  const before = await appointments();
  expect(before.error).toBeNull();
  expect(before.data?.length).toBeGreaterThan(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/sign-in?next=%2F%3Fview%3Djobs");
  await page.getByLabel("Email", { exact: true }).fill("tenant-a-tech@example.test");
  await page.getByLabel("Password", { exact: true }).fill("MowGlowLocalTest123!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  const visit = page.getByRole("region", { name: "Jobs list" }).getByRole("article").filter({ hasText: customer });
  await expect(page.getByLabel("Assigned to")).toHaveValue("mine");
  await visit.getByRole("button", { name: "Complete job", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Job completed" })).toContainText("Next visit booked");
  await page.getByRole("button", { name: /History/ }).click();
  await expect(visit.getByText("Completed", { exact: true })).toBeVisible();
  await expect(visit.getByRole("button", { name: /invoice/ })).toHaveCount(0);

  const after = await appointments();
  expect(after.error).toBeNull();
  expect(after.data).toEqual(before.data?.map((entry) => entry.id === booked.data ? { ...entry, status: "completed" } : entry));
});
