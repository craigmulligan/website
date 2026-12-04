import assert from "node:assert/strict";
import { test } from "node:test";
import { isScheduledDay, isDate, localToday, monthDays, periodCount, periodStart, shiftDay, shiftPeriod, streak, streakStats, weeklyCompletion } from "../static/p/habits/model.js";

test("validates actual dates, including leap years", () => {
  assert.equal(isDate("2024-02-29"), true);
  for (const date of ["2025-02-29", "2025-04-31", "2025-13-01", "2025-1-01", null, "bad"]) {
    assert.equal(isDate(date), false);
  }
});

test("localToday uses local components rather than an ISO UTC date", () => {
  const date = new Date(2025, 0, 2, 0, 5);
  assert.equal(localToday(date), "2025-01-02");
});

test("weeks start Monday and cross year boundaries", () => {
  assert.equal(periodStart("2025-01-05", "week"), "2024-12-30");
  assert.equal(periodStart("2025-01-06", "week"), "2025-01-06");
  assert.equal(shiftPeriod("2025-01-06", "week", -1), "2024-12-30");
});

test("date arithmetic handles leap days, DST dates, and month boundaries", () => {
  assert.equal(shiftDay("2024-02-28", 1), "2024-02-29");
  assert.equal(shiftDay("2025-03-09", 1), "2025-03-10");
  assert.equal(shiftPeriod("2025-01-31", "month", 1), "2025-02-01");
  assert.equal(shiftPeriod("2025-01-31", "month", -1), "2024-12-01");
});

test("period counts include multiple check-ins and exclude other periods", () => {
  const entries = [
    { date: "2025-01-05", count: 5 },
    { date: "2025-01-06", count: 2 },
    { date: "2025-01-12", count: 1 },
    { date: "2025-01-13", count: 4 },
    { date: "2025-02-01", count: 10 },
  ];
  assert.equal(periodCount(entries, "2025-01-07", "week"), 3);
  assert.equal(periodCount(entries, "2025-01-06", "day"), 2);
  assert.equal(periodCount(entries, "2025-01-15", "month"), 12);
});

test("streak waits until the current period ends before breaking", () => {
  const habit = { period: "day", target: 2, created_on: "2025-01-01" };
  const entries = [{ date: "2025-01-01", count: 2 }, { date: "2025-01-02", count: 3 }, { date: "2025-01-03", count: 1 }];
  assert.equal(streak(habit, entries, "2025-01-03"), 2);
  assert.equal(streak(habit, entries, "2025-01-04"), 0);
  entries[2].count = 2;
  assert.equal(streak(habit, entries, "2025-01-03"), 3);
});

test("weekly and monthly streaks count successful periods, not individual days", () => {
  assert.equal(streak({ period: "week", target: 3, created_on: "2024-12-30" }, [
    { date: "2025-01-01", count: 3 }, { date: "2025-01-06", count: 2 }, { date: "2025-01-07", count: 1 },
  ], "2025-01-13"), 2);
  assert.equal(streak({ period: "month", target: 2, created_on: "2024-12-01" }, [
    { date: "2024-12-12", count: 2 }, { date: "2025-01-12", count: 2 },
  ], "2025-02-01"), 2);
});

test("streak statistics track the current run, best run, and all complete periods", () => {
  const habit = { period: "day", target: 2, created_on: "2025-01-01" };
  const entries = [
    { date: "2025-01-01", count: 2 },
    { date: "2025-01-02", count: 3 },
    { date: "2025-01-03", count: 2 },
    { date: "2025-01-05", count: 2 },
    { date: "2025-01-06", count: 1 },
  ];
  const stats = streakStats(habit, entries, "2025-01-06");
  assert.equal(stats.current, 1);
  assert.equal(stats.best, 3);
  assert.equal(stats.completed, 4);
  assert.deepEqual(stats.periods.map((period) => period.percent), [100, 100, 100, 0, 100, 50]);
  assert.equal(stats.periods.at(-1).isCurrent, true);
  assert.equal(streakStats(habit, entries, "2025-01-07").current, 0);
  entries.at(-1).count = 2;
  assert.equal(streakStats(habit, entries, "2025-01-06").current, 2);
});

test("period history includes missed weeks and excludes future and pre-creation entries", () => {
  const habit = { period: "week", target: 3, created_on: "2024-12-31" };
  const stats = streakStats(habit, [
    { date: "2024-12-30", count: 100 },
    { date: "2025-01-01", count: 2 },
    { date: "2025-01-02", count: 1 },
    { date: "2025-01-13", count: 2 },
    { date: "2025-01-15", count: 100 },
  ], "2025-01-14");
  assert.equal(stats.current, 0);
  assert.equal(stats.best, 1);
  assert.equal(stats.completed, 1);
  assert.deepEqual(stats.periods.map((period) => [period.start, period.percent]), [
    ["2024-12-30", 100], ["2025-01-06", 0], ["2025-01-13", 66],
  ]);
});

test("monthly streaks update after undoing a completion and handle new habits", () => {
  const habit = { period: "month", target: 2, created_on: "2024-12-15" };
  const entries = [{ date: "2024-12-20", count: 2 }, { date: "2025-01-05", count: 2 }];
  const stats = streakStats(habit, entries, "2025-02-01");
  assert.equal(stats.current, 2);
  assert.equal(stats.best, 2);
  assert.equal(stats.completed, 2);
  entries[1].count = 1;
  const undone = streakStats(habit, entries, "2025-02-01");
  assert.equal(undone.current, 0);
  assert.equal(undone.best, 1);
  assert.equal(undone.completed, 1);
  const fresh = streakStats(habit, [], "2024-12-15");
  assert.equal(fresh.current, 0);
  assert.equal(fresh.best, 0);
  assert.equal(fresh.completed, 0);
  assert.equal(fresh.periods.length, 1);
});

test("daily summaries count successful days, not the total events in a week", () => {
  const habit = { period: "day", target: 2, created_on: "2025-01-06" };
  const stats = streakStats(habit, [
    { date: "2025-01-06", count: 14 },
    { date: "2025-01-07", count: 1 },
  ], "2025-01-13");
  const weeks = weeklyCompletion(stats.periods);
  assert.deepEqual(weeks[0], {
    start: "2025-01-06", count: 1, total: 7, isCurrent: false, complete: false, percent: 14,
  });
  assert.equal(weeks[1].total, 1);
  assert.equal(weeks[1].isCurrent, true);
  assert.equal(stats.best, 1);
});

test("weekly summaries exclude future and pre-creation days, including across years", () => {
  const habit = { period: "day", target: 1, created_on: "2024-12-31" };
  const entries = ["2024-12-31", "2025-01-01", "2025-01-02"].map((date) => ({ date, count: 1 }));
  const weeks = weeklyCompletion(streakStats(habit, entries, "2025-01-02").periods);
  assert.deepEqual(weeks, [{
    start: "2024-12-30", count: 3, total: 3, isCurrent: true, complete: true, percent: 100,
  }]);
  assert.deepEqual(weeklyCompletion([]), []);
});

test("seven successful days make a full week and undo changes its percentage", () => {
  const habit = { period: "day", target: 2, created_on: "2025-01-06" };
  const entries = Array.from({ length: 7 }, (_, index) => ({ date: shiftDay(habit.created_on, index), count: 2 }));
  const before = weeklyCompletion(streakStats(habit, entries, "2025-01-13").periods);
  assert.equal(before[0].percent, 100);
  assert.equal(before[0].complete, true);
  entries[0].count = 1;
  const after = weeklyCompletion(streakStats(habit, entries, "2025-01-13").periods);
  assert.equal(after[0].percent, 85);
  assert.equal(after[0].count, 6);
  assert.equal(after[0].complete, false);
});

test("weekday and weekend schedules use calendar days across year boundaries", () => {
  for (const [date, weekend] of [["2024-12-30", false], ["2024-12-31", false], ["2025-01-01", false], ["2025-01-02", false], ["2025-01-03", false], ["2025-01-04", true], ["2025-01-05", true]]) {
    assert.equal(isScheduledDay({ period: "day", schedule: "weekdays" }, date), !weekend);
    assert.equal(isScheduledDay({ period: "day", schedule: "weekends" }, date), weekend);
    assert.equal(isScheduledDay({ period: "day" }, date), true);
  }
});

test("weekday streaks skip weekends but break on missed scheduled days", () => {
  const habit = { period: "day", schedule: "weekdays", target: 2, created_on: "2025-01-03" };
  const entries = [{ date: "2025-01-03", count: 2 }, { date: "2025-01-04", count: 100 }];
  const weekend = streakStats(habit, entries, "2025-01-05");
  assert.equal(weekend.current, 1);
  assert.equal(weekend.completed, 1);
  assert.equal(weekend.periods.length, 1);
  assert.equal(weeklyCompletion(weekend.periods, "2025-01-05")[0].isCurrent, true);
  assert.equal(streak(habit, entries, "2025-01-06"), 1);
  assert.equal(streak(habit, entries, "2025-01-07"), 0);
  entries.push({ date: "2025-01-06", count: 2 });
  assert.equal(streak(habit, entries, "2025-01-07"), 2);
  entries[0].count = 1;
  assert.equal(streak(habit, entries, "2025-01-07"), 1);
});

test("weekend streaks skip weekdays, including when created on a rest day", () => {
  const habit = { period: "day", schedule: "weekends", target: 1, created_on: "2025-01-01" };
  assert.deepEqual(streakStats(habit, [], "2025-01-03").periods, []);
  const entries = ["2025-01-04", "2025-01-05"].map((date) => ({ date, count: 1 }));
  assert.equal(streak(habit, entries, "2025-01-10"), 2);
  assert.equal(streak(habit, entries, "2025-01-11"), 2);
  assert.equal(streak(habit, entries, "2025-01-12"), 0);
  const weeks = weeklyCompletion(streakStats(habit, entries, "2025-01-10").periods, "2025-01-10");
  assert.deepEqual(weeks, [{ start: "2024-12-30", count: 2, total: 2, isCurrent: false, complete: true, percent: 100 }]);
});

test("scheduled weekly percentages exclude rest days and do not spread extra events", () => {
  for (const [schedule, total, first] of [["weekdays", 5, "2025-01-06"], ["weekends", 2, "2025-01-11"]]) {
    const habit = { period: "day", schedule, target: 2, created_on: "2025-01-06" };
    const stats = streakStats(habit, [{ date: first, count: 20 }], "2025-01-12");
    const week = weeklyCompletion(stats.periods, "2025-01-12")[0];
    assert.equal(week.total, total);
    assert.equal(week.count, 1);
    assert.equal(week.percent, Math.floor(100 / total));
    assert.equal(week.isCurrent, true);
  }
});

test("calendar starts Monday and has the correct number of days", () => {
  const february = monthDays("2024-02");
  assert.deepEqual(february.slice(0, 4), [null, null, null, "2024-02-01"]);
  assert.equal(february.at(-1), "2024-02-29");
  assert.equal(february.filter(Boolean).length, 29);
  assert.equal(monthDays("2025-06")[6], "2025-06-01");
});
