import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../scripts/sqlite-d1.js";

test("migration removes shared data and legacy tables, then preserves private data on restart", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "habits-migration-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "habits.sqlite");
  const legacy = new DatabaseSync(path);
  legacy.exec("PRAGMA foreign_keys = ON");
  legacy.exec(readFileSync(new URL("../migrations/0001_habits.sql", import.meta.url), "utf8"));
  legacy.exec("INSERT INTO habits (id, name, period, target, created_on) VALUES ('old', 'Shared habit', 'day', 1, '2025-01-01')");
  legacy.exec("INSERT INTO habit_events (id, habit_id, date) VALUES ('old-event', 'old', '2025-01-01')");
  legacy.close();

  let db = openDatabase(path);
  t.after(() => db.close());
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM user_habits").first()).count, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM user_habit_events").first()).count, 0);
  // Old deployments must fail rather than return another user's private data.
  await assert.rejects(db.prepare("SELECT * FROM habits").all(), /no such table/);
  await assert.rejects(db.prepare("SELECT * FROM habit_events").all(), /no such table/);
  await assert.rejects(db.prepare("INSERT INTO user_habits (id, name, period, target, created_on) VALUES ('bad', 'No owner', 'day', 1, '2025-01-01')").run(), /NOT NULL/);
  await db.prepare("INSERT INTO user_habits (id, owner_id, name, period, target, created_on) VALUES (?, ?, ?, ?, ?, ?)")
    .bind("new", "user-a", "Private habit", "day", 1, "2025-01-01").run();
  await db.prepare("INSERT INTO user_habit_events (id, habit_id, date) VALUES (?, ?, ?)")
    .bind("event", "new", "2025-01-01").run();
  db.close();
  db = openDatabase(path);
  assert.equal((await db.prepare("SELECT owner_id FROM user_habits WHERE id = 'new'").first()).owner_id, "user-a");
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM user_habit_events").first()).count, 1);
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM local_migrations").first()).count, 3);
});

test("schedule migration preserves existing habits and check-ins", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON");
    for (const name of ["0001_habits.sql", "0002_user_habits.sql"]) {
      db.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
    }
    for (const period of ["day", "week", "month"]) {
      db.prepare("INSERT INTO user_habits (id, owner_id, name, period, target, created_on) VALUES (?, 'user-a', 'Read', ?, 2, '2025-01-01')").run(period, period);
      db.prepare("INSERT INTO user_habit_events (id, habit_id, date) VALUES ('event', ?, '2025-01-02')").run(period);
    }
    db.exec(readFileSync(new URL("../migrations/0003_habit_schedules.sql", import.meta.url), "utf8"));
    const habits = db.prepare("SELECT * FROM user_habits").all();
    assert.equal(habits.length, 3);
    assert.ok(habits.every((habit) => habit.schedule === "everyday" && habit.target === 2 && habit.owner_id === "user-a"));
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM user_habit_events").get().count, 3);
    assert.throws(() => db.exec("UPDATE user_habits SET schedule = 'weekdays' WHERE period = 'week'"), /CHECK/);
    assert.throws(() => db.exec("UPDATE user_habits SET schedule = 'invalid' WHERE period = 'day'"), /CHECK/);
  } finally {
    db.close();
  }
});
