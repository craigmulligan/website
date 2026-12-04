import { isScheduledDay, localToday, monthDays, periodCount, periodStart, shiftDay, shiftPeriod, streakStats, weeklyCompletion } from "./model.js";

const $ = (id) => document.getElementById(id);
const api = "/p/api/habits";
let habits = [];
let entries = [];
let selectedId = new URL(window.location.href).searchParams.get("habit") || undefined;
let selectedDate = localToday();
let month = selectedDate.slice(0, 7);
let busy = false;
let loaded = false;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function formatDate(date, options = { month: "short", day: "numeric" }) {
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

function habitEntries(id) { return entries.filter((entry) => entry.habit_id === id); }
function dayCount(id, date) { return entries.find((entry) => entry.habit_id === id && entry.date === date)?.count ?? 0; }
function currentHabit() { return habits.find((habit) => habit.id === selectedId); }
function scheduleLabel(habit) {
  return { weekdays: "Weekdays only", weekends: "Weekends only" }[habit.schedule] ?? "Every day";
}

function habitUrl(id) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("habit", id);
  else url.searchParams.delete("habit");
  url.hash = "";
  return url;
}

function updateHabitUrl(method = "replaceState") {
  const url = habitUrl(selectedId);
  if (url.href !== window.location.href) window.history[method](null, "", url);
}

function selectHabit(id, method = "pushState") {
  selectedId = id;
  selectedDate = localToday();
  month = selectedDate.slice(0, 7);
  updateHabitUrl(method);
}

async function request(path = "", method = "GET", data) {
  const response = await fetch(`${api}${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  const contentType = response.headers.get("Content-Type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new Error("Your login may have expired. Reload the page to sign in again.");
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "The request failed. Please try again.");
  return result;
}

async function load() {
  const data = await request();
  habits = data.habits;
  entries = data.entries;
  if (!currentHabit()) selectHabit(habits[0]?.id, "replaceState");
  else updateHabitUrl();
  loaded = true;
}

function showError(error) {
  $("error").textContent = error.message;
  $("error").hidden = false;
}

async function mutate(action, message) {
  if (busy) return;
  busy = true;
  $("error").hidden = true;
  $("status").textContent = "Saving…";
  document.querySelectorAll("button, input, select").forEach((node) => { node.disabled = true; });
  let saved = false;
  try {
    await action();
    saved = true;
    await load();
    $("status").textContent = message;
  } catch (error) {
    showError(new Error(saved ? "Saved, but could not refresh. Reload the page to see the latest data." : `${error.message} If the connection failed, reload before retrying.`));
    $("status").textContent = "";
  } finally {
    busy = false;
    document.querySelectorAll("input, select").forEach((node) => { node.disabled = false; });
    render();
  }
}

function checkIn(id, date) {
  const eventId = crypto.randomUUID();
  return mutate(() => request(`/${id}/events`, "POST", { id: eventId, date }), "Check-in saved.");
}

function render() {
  const focusedId = document.activeElement?.id;
  const today = localToday();
  $("today-label").textContent = formatDate(today, { weekday: "short", month: "short", day: "numeric" });
  $("overview").hidden = !loaded;
  $("empty").hidden = habits.length > 0;
  $("habit-list").replaceChildren();
  for (const habit of habits) {
    const count = periodCount(habitEntries(habit.id), today, habit.period);
    const remaining = Math.max(0, habit.target - count);
    const scheduled = isScheduledDay(habit, today);
    const row = element("div", undefined, "habit-row");
    const info = element("div", undefined, "habit-info");
    const name = element("a", habit.name, "habit-name");
    name.href = habitUrl(habit.id).href;
    name.id = `habit-${habit.id}`;
    if (habit.id === selectedId) name.setAttribute("aria-current", "true");
    name.addEventListener("click", (event) => {
      // Keep normal link behavior for opening or copying a habit in another tab.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (busy) return;
      selectHabit(habit.id);
      render();
    });
    const progress = element("div", undefined, "habit-progress");
    if (scheduled) {
      progress.append(element("span", remaining ? `${remaining} left` : "Target met", "remaining"));
      progress.append(document.createTextNode(` · ${count}/${habit.target} ${habit.period === "day" ? "today" : `this ${habit.period}`}`));
    } else {
      progress.append(element("span", "Rest day", "remaining"));
    }
    if (habit.schedule && habit.schedule !== "everyday") progress.append(document.createTextNode(` · ${scheduleLabel(habit)}`));
    const todayCount = dayCount(habit.id, today);
    if (habit.period !== "day" && todayCount) progress.append(document.createTextNode(` · ${todayCount} today`));
    info.append(name, progress);
    const check = element("button", "+ Check in", "habit-check");
    check.id = `check-${habit.id}`;
    check.type = "button";
    check.disabled = busy || !scheduled;
    check.setAttribute("aria-label", `Check in: ${habit.name}`);
    check.addEventListener("click", () => checkIn(habit.id, localToday()));
    row.append(info, check);
    $("habit-list").append(row);
  }

  const habit = currentHabit();
  $("history").hidden = !habit;
  if (habit) renderCalendar(habit, today);
  if (loaded && habits.length === 0) $("new-habit").open = true;
  document.querySelectorAll("button").forEach((node) => {
    // Preserve schedule, date-navigation, and undo restrictions.
    if (!node.closest("#history") && !node.classList.contains("habit-check")) node.disabled = busy;
  });
  if (focusedId) $(focusedId)?.focus({ preventScroll: true });
}

function renderCalendar(habit, today) {
  const history = habitEntries(habit.id);
  const stats = streakStats(habit, history, today);
  const units = (count) => `${count} ${habit.period}${count === 1 ? "" : "s"}`;
  $("history-title").textContent = habit.name;
  $("streak").textContent = `${habit.target} per ${habit.period}${habit.period === "day" ? ` · ${scheduleLabel(habit)}` : ""} · 100% means the target is met`;
  $("current-streak").textContent = units(stats.current);
  $("best-streak").textContent = units(stats.best);
  $("completed-periods").textContent = units(stats.completed);
  const daily = habit.period === "day";
  const summaryPeriod = daily ? "week" : habit.period;
  const summaries = daily ? weeklyCompletion(stats.periods, today) : stats.periods.map((period) => ({ ...period, total: habit.target }));
  $("completed-periods-label").textContent = daily ? "Days at 100%" : "100% periods";
  $("weekly-summary").hidden = !daily;
  if (daily) {
    const week = summaries.find((period) => period.isCurrent);
    $("weekly-summary").textContent = week
      ? `This week: ${week.count}/${week.total} days completed · ${week.percent}% so far · In progress`
      : "This week: No scheduled days yet.";
  }
  const recent = summaries.slice(-12);
  $("recent-periods-label").textContent = `Last ${recent.length} ${summaryPeriod}${recent.length === 1 ? "" : "s"} · oldest to newest`;
  $("period-history").replaceChildren();
  for (const period of recent) {
    const tile = element("li");
    const dateLabel = formatDate(period.start, summaryPeriod === "month" ? { month: "short", year: "2-digit" } : { month: "short", day: "numeric" });
    const end = shiftDay(shiftPeriod(period.start, summaryPeriod, 1), -1);
    const range = `${formatDate(period.start, { dateStyle: "medium" })} – ${formatDate(end, { dateStyle: "medium" })}`;
    const description = `${range}: ${period.count} of ${period.total}${daily ? " days completed" : ""}, ${period.percent}%${period.isCurrent ? ", in progress" : ""}`;
    tile.title = description;
    tile.setAttribute("aria-label", description);
    tile.classList.toggle("complete", period.complete);
    tile.classList.toggle("current", period.isCurrent);
    tile.append(element("span", dateLabel), element("strong", `${period.percent}%`));
    if (daily) tile.append(element("span", `${period.count}/${period.total} days`));
    tile.append(element("span", period.isCurrent ? "In progress" : period.complete ? "✓" : "—", "period-state"));
    $("period-history").append(tile);
  }
  $("month-label").textContent = formatDate(`${month}-01`, { month: "long", year: "numeric" });
  $("previous-month").disabled = busy || month <= habit.created_on.slice(0, 7);
  $("next-month").disabled = busy || month >= today.slice(0, 7);
  $("delete-habit").disabled = busy;
  $("calendar").replaceChildren();
  for (const date of monthDays(month)) {
    if (!date) { $("calendar").append(element("span")); continue; }
    const events = dayCount(habit.id, date);
    const scheduled = isScheduledDay(habit, date);
    const completed = scheduled && periodCount(history, date, habit.period) >= habit.target;
    const button = element("button");
    button.type = "button";
    button.id = `date-${date}`;
    button.append(element("span", Number(date.slice(-2))));
    button.append(element("span", !scheduled ? "Rest" : events ? `${events} ✓` : "", "event-count"));
    button.classList.toggle("has-events", events > 0);
    button.classList.toggle("period-complete", completed && date <= today && date >= habit.created_on);
    button.disabled = busy || !scheduled || date > today || date < habit.created_on;
    button.setAttribute("aria-label", `${formatDate(date, { dateStyle: "full" })}: ${scheduled ? `${events} check-ins` : "Rest day"}${completed ? ", period target met" : ""}`);
    button.setAttribute("aria-pressed", String(date === selectedDate));
    if (date === today) button.setAttribute("aria-current", "date");
    button.addEventListener("click", () => { selectedDate = date; render(); });
    $("calendar").append(button);
  }
  const events = dayCount(habit.id, selectedDate);
  $("selected-date").textContent = selectedDate === today ? "Today" : formatDate(selectedDate, { weekday: "short", month: "short", day: "numeric" });
  $("day-count").textContent = `${events} check-in${events === 1 ? "" : "s"}`;
  $("undo-day").disabled = busy || events === 0;
  $("check-in-day").disabled = busy || !isScheduledDay(habit, selectedDate) || selectedDate > today || selectedDate < habit.created_on;
  const start = periodStart(selectedDate, habit.period);
  const end = shiftDay(shiftPeriod(start, habit.period, 1), -1);
  const range = habit.period === "day" ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
  $("period-detail").textContent = isScheduledDay(habit, selectedDate)
    ? `${range}: ${periodCount(history, selectedDate, habit.period)} of ${habit.target} complete.`
    : `${range}: Rest day · ${scheduleLabel(habit)}.`;
}

function changeMonth(amount) {
  month = shiftPeriod(`${month}-01`, "month", amount).slice(0, 7);
  selectedDate = month === localToday().slice(0, 7) ? localToday() : `${month}-01`;
  if (selectedDate < currentHabit().created_on) selectedDate = currentHabit().created_on;
  render();
}
$("previous-month").addEventListener("click", () => changeMonth(-1));
$("next-month").addEventListener("click", () => changeMonth(1));
$("check-in-day").addEventListener("click", () => checkIn(selectedId, selectedDate));
$("undo-day").addEventListener("click", () => mutate(
  () => request(`/${selectedId}/events`, "DELETE", { date: selectedDate }), "Check-in removed.",
));
$("delete-habit").addEventListener("click", () => {
  if (confirm(`Delete “${currentHabit().name}” and all its check-ins? This cannot be undone.`)) {
    mutate(() => request(`/${selectedId}`, "DELETE"), "Habit deleted.");
  }
});
$("open-form").addEventListener("click", (event) => {
  event.preventDefault();
  $("new-habit").open = true;
  $("habit-form").elements.name.focus();
});
$("habit-form").elements.period.addEventListener("change", (event) => {
  $("schedule-field").hidden = event.target.value !== "day";
  if (event.target.value !== "day") $("habit-form").elements.schedule.value = "everyday";
});
$("habit-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  mutate(async () => {
    const habit = await request("", "POST", {
      name: data.get("name"), period: data.get("period"), target: Number(data.get("target")), date: localToday(),
      schedule: data.get("schedule"),
    });
    selectHabit(habit.id);
    form.reset();
    $("schedule-field").hidden = false;
    $("new-habit").open = false;
  }, "Habit added.");
});

window.addEventListener("popstate", () => {
  const id = new URL(window.location.href).searchParams.get("habit");
  if (!loaded) {
    selectedId = id || undefined;
    return;
  }
  selectHabit(habits.some((habit) => habit.id === id) ? id : habits[0]?.id, "replaceState");
  render();
});

// Refresh on return to the tab, including after a date boundary or another device's changes.
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || busy) return;
  try { await load(); render(); } catch (error) { showError(error); }
});

try {
  await load();
  $("status").textContent = "";
  render();
} catch (error) {
  $("status").textContent = "";
  showError(error);
}
