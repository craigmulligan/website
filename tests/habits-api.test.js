import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../scripts/sqlite-d1.js";
import { handleHabitsRequest } from "../lib/habits-api.js";

const origin = "https://craigmulligan.com";
function setup(t) {
  const db = openDatabase();
  t.after(() => db.close());
  async function call(path = "", method = "GET", data, headers = {}) {
    const response = await handleHabitsRequest({
      request: new Request(`${origin}/p/api/habits${path}`, {
        method,
        headers: { Origin: origin, "Content-Type": "application/json", ...headers },
        body: data === undefined ? undefined : JSON.stringify(data),
      }),
      env: { HABITS_DB: db },
    });
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    return { status: response.status, data: await response.json() };
  }
  async function create(overrides = {}) {
    return call("", "POST", { name: "Read", period: "day", target: 2, date: "2025-01-01", ...overrides });
  }
  return { db, call, create };
}

test("creates daily, weekly, and monthly habits", async (t) => {
  const { create, call } = setup(t);
  assert.deepEqual((await call()).data, { habits: [], entries: [] });
  for (const period of ["day", "week", "month"]) {
    assert.equal((await create({ name: `  ${period} habit  `, period })).status, 201);
  }
  const result = await call();
  assert.equal(result.data.habits.length, 3);
  assert.ok(result.data.habits.every((habit) => habit.name === habit.name.trim()));
});

test("check-ins accumulate, duplicate event IDs are idempotent, and undo removes one", async (t) => {
  const { call, create } = setup(t);
  const { data: habit } = await create();
  const event = { id: crypto.randomUUID(), date: "2025-01-02" };
  const path = `/${habit.id}/events`;
  assert.equal((await call(path, "POST", event)).status, 201);
  assert.equal((await call(path, "POST", event)).status, 201);
  await call(path, "POST", { ...event, id: crypto.randomUUID() });
  assert.deepEqual((await call()).data.entries, [{ habit_id: habit.id, date: event.date, count: 2 }]);
  await call(path, "DELETE", { date: event.date });
  assert.equal((await call()).data.entries[0].count, 1);
  await call(path, "DELETE", { date: event.date });
  await call(path, "DELETE", { date: event.date });
  assert.deepEqual((await call()).data.entries, []);
});

test("deleting a habit cascades to its events without affecting other habits", async (t) => {
  const { call, create } = setup(t);
  const first = (await create()).data;
  const second = (await create({ name: "Move" })).data;
  for (const habit of [first, second]) await call(`/${habit.id}/events`, "POST", { id: crypto.randomUUID(), date: "2025-01-02" });
  assert.equal((await call(`/${first.id}`, "DELETE")).status, 200);
  const data = (await call()).data;
  assert.equal(data.habits.length, 1);
  assert.equal(data.entries.length, 1);
  assert.equal(data.entries[0].habit_id, second.id);
});

test("rejects invalid names, periods, targets, and calendar dates", async (t) => {
  const { create } = setup(t);
  for (const values of [
    { name: " " }, { name: "x".repeat(81) }, { name: 1 },
    { period: "year" }, { target: 0 }, { target: 101 }, { target: 1.5 }, { target: "2" },
    { date: "2025-02-30" }, { date: "yesterday" },
  ]) assert.equal((await create(values)).status, 400, JSON.stringify(values));
});

test("rejects cross-site and missing-origin writes", async (t) => {
  const { call } = setup(t);
  for (const Origin of ["https://other.example", "null", ""]) {
    assert.equal((await call("", "POST", {}, { Origin })).status, 403);
    assert.equal((await call(`/${crypto.randomUUID()}`, "DELETE", undefined, { Origin })).status, 403);
  }
});

test("rejects invalid event dates and reused IDs for another habit", async (t) => {
  const { call, create } = setup(t);
  const first = (await create()).data;
  const second = (await create()).data;
  const event = { id: crypto.randomUUID(), date: "2025-01-02" };
  await call(`/${first.id}/events`, "POST", event);
  assert.equal((await call(`/${second.id}/events`, "POST", event)).status, 409);
  for (const date of ["2024-12-31", "2025-02-30", "9998-12-30"]) {
    assert.equal((await call(`/${first.id}/events`, "POST", { ...event, date })).status, 400);
  }
  assert.equal((await call(`/${first.id}/events`, "POST", { id: "bad", date: event.date })).status, 400);
});

test("reports missing habits, unsupported methods, bad JSON, and missing bindings", async (t) => {
  const { call } = setup(t);
  assert.equal((await call(`/${crypto.randomUUID()}/events`, "POST", {})).status, 404);
  assert.equal((await call("", "PUT", {})).status, 405);
  assert.equal((await call("", "POST", {}, { "Content-Type": "text/plain" })).status, 400);
  assert.equal((await call("", "POST", ["not an object"])).status, 400);
  assert.equal((await call("", "POST", { name: "x".repeat(5000) })).status, 400);
  const response = await handleHabitsRequest({ request: new Request(`${origin}/p/api/habits`), env: {} });
  assert.equal(response.status, 503);
});

test("names are stored as text, not interpreted as SQL", async (t) => {
  const { call, create } = setup(t);
  const name = "<script>alert(1)</script>'; DROP TABLE habits; --";
  assert.equal((await create({ name })).status, 201);
  assert.equal((await call()).data.habits[0].name, name);
});
