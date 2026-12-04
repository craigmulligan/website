import { expect, test } from "@playwright/test";
import { localToday, periodStart, shiftDay } from "../static/p/habits/model.js";

const origin = "http://localhost:8790";
const headers = { Origin: origin };

test.beforeEach(async ({ request }) => {
  const data = await (await request.get("/p/api/habits")).json();
  for (const habit of data.habits) await request.delete(`/p/api/habits/${habit.id}`, { headers });
});

test("create, check in repeatedly, undo, reload, and delete", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/habits");
  await expect(page).toHaveURL(/\/p\/habits\/$/);
  await expect(page.getByText("No habits yet. Start with one small thing.")).toBeVisible();
  await page.getByLabel("Habit", { exact: true }).fill("Read");
  await page.getByLabel("Times", { exact: true }).fill("2");
  await page.getByRole("combobox", { name: "Per", exact: true }).selectOption("day");
  await page.getByRole("button", { name: "Add habit", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Habit added.");
  await expect(page).toHaveURL(/\/p\/habits\/\?habit=[0-9a-f-]+$/);
  await expect(page.locator(".habit-progress")).toContainText("2 left · 0/2 today");
  await page.getByRole("button", { name: "Check in: Read", exact: true }).click();
  await expect(page.locator(".habit-progress")).toContainText("1 left · 1/2 today");
  await page.getByRole("button", { name: "Check in: Read", exact: true }).click();
  await expect(page.locator(".habit-progress")).toContainText("Target met · 2/2 today");
  await expect(page.locator("#current-streak")).toHaveText("1 day");
  await expect(page.locator("#best-streak")).toHaveText("1 day");
  await expect(page.locator("#completed-periods")).toHaveText("1 day");
  await expect(page.locator("#period-history .complete")).toHaveCount(1);
  await expect(page.locator("#period-history .current")).toContainText("100%");
  await expect(page.locator("#recent-periods-label")).toContainText("Last 1 week");
  await expect(page.locator("#weekly-summary")).toHaveText("This week: 1/1 days completed · 100% so far · In progress");
  await expect(page.locator('[aria-current="date"]')).toHaveClass(/period-complete/);
  await page.reload();
  await expect(page.locator("#day-count")).toHaveText("2 check-ins");
  await page.getByRole("button", { name: "Undo one", exact: true }).click();
  await expect(page.locator("#day-count")).toHaveText("1 check-in");
  await expect(page.locator("#current-streak")).toHaveText("0 days");
  await expect(page.locator("#best-streak")).toHaveText("0 days");
  await expect(page.locator("#period-history .current strong")).toHaveText("0%");
  await expect(page.locator("#weekly-summary")).toContainText("0/1 days completed");
  await expect(page.locator("#period-history .complete")).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete habit", exact: true }).click();
  await expect(page.getByText("No habits yet. Start with one small thing.")).toBeVisible();
  await expect(page).toHaveURL(/\/p\/habits\/$/);
  expect(errors).toEqual([]);
});

test("weekly and monthly banners, past-date correction, calendar navigation, and mobile layout", async ({ page, request }) => {
  const today = localToday();
  const yesterday = shiftDay(today, -1);
  for (const [name, period, target] of [["Move", "week", 3], ["Call home", "month", 2]]) {
    await request.post("/p/api/habits", { headers, data: { name, period, target, date: shiftDay(today, -65) } });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/habits");
  await expect(page.locator("#habit-list")).toContainText("3 left · 0/3 this week");
  await expect(page.locator("#habit-list")).toContainText("2 left · 0/2 this month");
  await page.getByRole("link", { name: "Move", exact: true }).click();
  if (yesterday.slice(0, 7) !== today.slice(0, 7)) await page.getByRole("button", { name: "Previous month" }).click();
  await page.locator(`#date-${yesterday}`).click();
  await page.locator("#check-in-day").click();
  await expect(page.locator("#day-count")).toHaveText("1 check-in");
  await expect(page.locator(`#date-${yesterday}`)).toHaveClass(/has-events/);
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.locator("#next-month")).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: ".local/habits-mobile.png", fullPage: true });
});

test("daily habits show weekly history without turning seven events into seven completed days", async ({ page, request }) => {
  const today = localToday();
  const previousMonday = shiftDay(periodStart(today, "week"), -7);
  const response = await request.post("/p/api/habits", { headers, data: {
    name: "Read daily", period: "day", target: 1, date: previousMonday,
  } });
  const { id } = await response.json();
  for (let count = 0; count < 7; count++) {
    await request.post(`/p/api/habits/${id}/events`, { headers, data: { id: crypto.randomUUID(), date: previousMonday } });
  }
  await page.goto(`/p/habits/?habit=${id}`);
  await expect(page.locator("#recent-periods-label")).toContainText("Last 2 weeks");
  await expect(page.locator("#period-history li").first()).toContainText("14%");
  await expect(page.locator("#period-history li").first()).toContainText("1/7 days");
  await expect(page.locator("#period-history .current")).toContainText("In progress");
  await expect(page.locator("#best-streak")).toHaveText("1 day");
  await expect(page.locator("#completed-periods-label")).toHaveText("Days at 100%");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("habit links restore selection, support browser history, and recover from deleted IDs", async ({ page, request, context }) => {
  const ids = [];
  for (const name of ["Read", "Move"]) {
    const response = await request.post("/p/api/habits", { headers, data: {
      name, period: "day", target: 1, date: localToday(),
    } });
    ids.push((await response.json()).id);
  }
  const [readId, moveId] = ids;
  await page.goto(`/habits?habit=${moveId}`);
  await expect(page).toHaveURL(`${origin}/p/habits/?habit=${moveId}`);
  await expect(page.locator("#history-title")).toHaveText("Move");
  await expect(page.getByRole("link", { name: "Read", exact: true })).toHaveAttribute("href", `${origin}/p/habits/?habit=${readId}`);
  await page.getByRole("link", { name: "Read", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/p/habits/?habit=${readId}`);
  await expect(page.locator("#history-title")).toHaveText("Read");
  await page.goBack();
  await expect(page.locator("#history-title")).toHaveText("Move");
  await expect(page).toHaveURL(`${origin}/p/habits/?habit=${moveId}`);
  await page.goForward();
  await expect(page.locator("#history-title")).toHaveText("Read");
  await page.reload();
  await expect(page.locator("#history-title")).toHaveText("Read");
  const otherTab = await context.newPage();
  await otherTab.goto(`${origin}/p/habits/?habit=${moveId}`);
  await expect(otherTab.locator("#history-title")).toHaveText("Move");
  await otherTab.close();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete habit", exact: true }).click();
  await expect(page.locator("#history-title")).toHaveText("Move");
  await expect(page).toHaveURL(`${origin}/p/habits/?habit=${moveId}`);
  await page.goto(`/p/habits/?habit=${readId}`);
  await expect(page.locator("#history-title")).toHaveText("Move");
  await expect(page).toHaveURL(`${origin}/p/habits/?habit=${moveId}`);
});

test("create weekday and weekend habits, retain schedules after reload, and reset the form", async ({ page }) => {
  await page.clock.install({ time: new Date(2025, 0, 12, 12) }); // Sunday
  await page.goto("/habits");
  for (const [schedule, name] of [["weekdays", "Work reading"], ["weekends", "Long walk"]]) {
    await page.locator("#open-form").click();
    await page.getByLabel("Habit", { exact: true }).fill(name);
    await page.getByLabel("Days", { exact: true }).selectOption(schedule);
    await page.getByRole("button", { name: "Add habit", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Habit added.");
    await page.reload();
    const check = page.getByRole("button", { name: `Check in: ${name}`, exact: true });
    if (schedule === "weekdays") {
      await expect(check).toBeDisabled();
      await expect(page.locator("#check-in-day")).toBeDisabled();
      await expect(page.locator("#period-detail")).toContainText("Rest day · Weekdays only");
      await expect(page.locator("#weekly-summary")).toHaveText("This week: No scheduled days yet.");
    } else {
      await check.click();
      await expect(page.locator("#day-count")).toHaveText("1 check-in");
      await expect(page.locator("#streak")).toContainText("Weekends only");
      await expect(page.getByRole("button", { name: "Check in: Work reading", exact: true })).toBeDisabled();
      await page.locator("#undo-day").click();
      await expect(page.locator("#day-count")).toHaveText("0 check-ins");
    }
  }
  await page.locator("#open-form").click();
  await page.getByLabel("Days", { exact: true }).selectOption("weekends");
  await page.getByRole("combobox", { name: "Per", exact: true }).selectOption("week");
  await expect(page.getByLabel("Days", { exact: true })).toBeHidden();
  await page.getByLabel("Habit", { exact: true }).fill("Weekly exercise");
  await page.getByRole("button", { name: "Add habit", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Habit added.");
  await page.locator("#open-form").click();
  await expect(page.getByLabel("Days", { exact: true })).toHaveValue("everyday");
  await expect(page.getByLabel("Days", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

for (const [schedule, first, rest, total] of [["weekdays", "2025-01-06", "2025-01-11", 5], ["weekends", "2025-01-11", "2025-01-06", 2]]) {
  test(`${schedule} history excludes rest days and supports past check-ins`, async ({ page, request }) => {
    await page.clock.install({ time: new Date(2025, 0, 12, 12) });
    const response = await request.post("/p/api/habits", { headers, data: {
      name: "Scheduled habit", period: "day", target: 1, schedule, date: "2025-01-06",
    } });
    const { id } = await response.json();
    await page.goto(`/p/habits/?habit=${id}`);
    await expect(page.locator(`#date-${rest}`)).toBeDisabled();
    await expect(page.locator(`#date-${rest}`)).toHaveAccessibleName(/Rest day/);
    await page.locator(`#date-${first}`).click();
    await page.locator("#check-in-day").click();
    await expect(page.locator("#weekly-summary")).toContainText(`1/${total} days completed`);
    await expect(page.locator("#period-history .current")).toContainText(`1/${total} days`);
    await page.locator("#undo-day").click();
    await expect(page.locator("#weekly-summary")).toContainText(`0/${total} days completed`);
  });
}

test("habit names are rendered as text and API failures are visible", async ({ page, request }) => {
  const name = "<img src=x onerror=alert(1)>";
  await request.post("/p/api/habits", { headers, data: { name, period: "day", target: 1, date: localToday() } });
  await page.goto("/habits");
  await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  await expect(page.locator("#habit-list img")).toHaveCount(0);
  await page.route("**/p/api/habits/*/events", (route) => route.fulfill({
    status: 503, contentType: "application/json", body: JSON.stringify({ error: "Database unavailable." }),
  }));
  await page.getByRole("button", { name: `Check in: ${name}`, exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Database unavailable.");
  await expect(page.locator(".habit-progress")).toContainText("0/1 today");
});
