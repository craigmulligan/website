// Date-only arithmetic uses UTC to avoid daylight-saving time changes.
export function isDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

export function localToday(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function shiftDay(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function periodStart(date, period) {
  if (period === "month") return `${date.slice(0, 7)}-01`;
  if (period === "week") {
    const day = new Date(`${date}T00:00:00Z`).getUTCDay();
    return shiftDay(date, -((day + 6) % 7));
  }
  return date;
}

export function shiftPeriod(date, period, amount) {
  const start = periodStart(date, period);
  if (period !== "month") return shiftDay(start, amount * (period === "week" ? 7 : 1));
  const value = new Date(`${start}T00:00:00Z`);
  value.setUTCMonth(value.getUTCMonth() + amount);
  return value.toISOString().slice(0, 10);
}

export function periodCount(entries, date, period) {
  const start = periodStart(date, period);
  const end = shiftPeriod(start, period, 1);
  return entries.reduce((sum, entry) => sum + (entry.date >= start && entry.date < end ? entry.count : 0), 0);
}

export function isScheduledDay(habit, date) {
  if (habit.period !== "day" || !habit.schedule || habit.schedule === "everyday") return true;
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  const weekend = day === 0 || day === 6;
  return habit.schedule === "weekends" ? weekend : !weekend;
}

export function streakStats(habit, entries, today) {
  const totals = new Map();
  for (const entry of entries) {
    if (entry.date < habit.created_on || entry.date > today || !isScheduledDay(habit, entry.date)) continue;
    const start = periodStart(entry.date, habit.period);
    totals.set(start, (totals.get(start) ?? 0) + entry.count);
  }

  const periods = [];
  const currentStart = periodStart(today, habit.period);
  let current = 0;
  let best = 0;
  let completed = 0;
  for (let start = periodStart(habit.created_on, habit.period); start <= currentStart; start = shiftPeriod(start, habit.period, 1)) {
    if (!isScheduledDay(habit, start)) continue;
    const count = totals.get(start) ?? 0;
    const complete = count >= habit.target;
    const isCurrent = start === currentStart;
    if (complete) {
      current++;
      completed++;
      best = Math.max(best, current);
    } else if (!isCurrent) {
      // An unfinished current period does not break the previous streak.
      current = 0;
    }
    periods.push({ start, count, complete, isCurrent, percent: Math.min(100, Math.floor(count / habit.target * 100)) });
  }
  return { current, best, completed, periods };
}

// Summarize daily targets by week without letting extra events cover missed days.
// Daily periods exclude rest days, dates before creation, and dates after today.
export function weeklyCompletion(dailyPeriods, today) {
  const weeks = new Map();
  for (const day of dailyPeriods) {
    const start = periodStart(day.start, "week");
    const week = weeks.get(start) ?? { start, count: 0, total: 0, isCurrent: false };
    week.total++;
    if (day.complete) week.count++;
    week.isCurrent ||= today ? start === periodStart(today, "week") : day.isCurrent;
    weeks.set(start, week);
  }
  return [...weeks.values()].map((week) => ({
    ...week,
    complete: week.count === week.total,
    percent: Math.floor(week.count / week.total * 100),
  }));
}

export function streak(habit, entries, today) {
  return streakStats(habit, entries, today).current;
}

export function monthDays(month) {
  const start = `${month}-01`;
  const end = shiftPeriod(start, "month", 1);
  const cells = Array((new Date(`${start}T00:00:00Z`).getUTCDay() + 6) % 7).fill(null);
  for (let date = start; date < end; date = shiftDay(date, 1)) cells.push(date);
  return cells;
}
