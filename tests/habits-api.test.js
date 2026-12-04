import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../scripts/sqlite-d1.js";
import { handleHabitsRequest } from "../lib/habits-api.js";

const origin = "https://craigmulligan.com";
function setup(t) {
  const db = openDatabase();
  t.after(() => db.close());
  async function call(path = "", method = "GET", data, headers = {}, ownerId = "user-a") {
    const response = await handleHabitsRequest({
      request: new Request(`${origin}/p/api/habits${path}`, {
        method,
        headers: { Origin: origin, "Content-Type": "application/json", ...headers },
        body: data === undefined ? undefined : JSON.stringify(data),
      }),
      env: { HABITS_DB: db },
      data: { accessUserId: ownerId },
    });
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    return { status: response.status, data: await response.json() };
  }
  async function create(overrides = {}, ownerId = "user-a") {
    return call("", "POST", { name: "Read", period: "day", target: 2, date: "2025-01-01", ...overrides }, {}, ownerId);
  }
  const asUser = (ownerId) => ({
    call: (path, method, data, headers) => call(path, method, data, headers, ownerId),
    create: (overrides) => create(overrides, ownerId),
  });
  return { db, call, create, asUser };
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
  assert.ok(result.data.habits.every((habit) => habit.schedule === "everyday"));
});

test("scheduled habits persist and accept check-ins only on scheduled dates", async (t) => {
  const { call, create } = setup(t);
  for (const [schedule, allowed, rest] of [["weekdays", "2025-01-03", "2025-01-04"], ["weekends", "2025-01-05", "2025-01-06"]]) {
    const created = await create({ schedule });
    assert.equal(created.status, 201);
    const id = created.data.id;
    const path = `/${id}/events`;
    assert.equal((await call(path, "POST", { id: crypto.randomUUID(), date: rest })).status, 400);
    const event = { id: crypto.randomUUID(), date: allowed };
    assert.equal((await call(path, "POST", event)).status, 201);
    assert.equal((await call(path, "POST", event)).status, 201);
    const data = (await call()).data;
    assert.equal(data.habits.find((habit) => habit.id === id).schedule, schedule);
    assert.deepEqual(data.entries.filter((entry) => entry.habit_id === id), [{ habit_id: id, date: allowed, count: 1 }]);
    assert.equal((await call(path, "DELETE", { date: allowed })).status, 200);
    assert.deepEqual((await call()).data.entries, []);
  }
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
    { schedule: "monday" }, { schedule: null }, { schedule: 1 },
    { period: "week", schedule: "weekdays" }, { period: "month", schedule: "weekends" },
  ]) assert.equal((await create(values)).status, 400, JSON.stringify(values));
});

test("rejects cross-site and missing-origin writes", async (t) => {
  const { call } = setup(t);
  for (const Origin of ["https://other.example", "null", ""]) {
    assert.equal((await call("", "POST", {}, { Origin })).status, 403);
    assert.equal((await call(`/${crypto.randomUUID()}`, "DELETE", undefined, { Origin })).status, 403);
  }
});

test("rejects invalid event dates and reused IDs for another date", async (t) => {
  const { call, create } = setup(t);
  const first = (await create()).data;
  const event = { id: crypto.randomUUID(), date: "2025-01-02" };
  await call(`/${first.id}/events`, "POST", event);
  assert.equal((await call(`/${first.id}/events`, "POST", { ...event, date: "2025-01-03" })).status, 409);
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
  const unauthenticated = await handleHabitsRequest({ request: new Request(`${origin}/p/api/habits`), env: {} });
  assert.equal(unauthenticated.status, 403);
  const response = await handleHabitsRequest({ request: new Request(`${origin}/p/api/habits`), env: {}, data: { accessUserId: "user-a" } });
  assert.equal(response.status, 503);
});

test("each user sees only their own habits and check-ins", async (t) => {
  const { create, call, asUser } = setup(t);
  const other = asUser("user-b");
  const first = (await create()).data;
  assert.deepEqual((await other.call()).data, { habits: [], entries: [] });
  const second = (await other.create({ name: "Move" })).data;
  // Identical event IDs are independent across habits and users.
  const event = { id: crypto.randomUUID(), date: "2025-01-02" };
  await call(`/${first.id}/events`, "POST", event);
  await other.call(`/${second.id}/events`, "POST", event);
  for (const [client, id] of [[{ call }, first.id], [other, second.id]]) {
    const result = (await client.call()).data;
    assert.deepEqual(result.habits.map((habit) => habit.id), [id]);
    assert.deepEqual(result.entries, [{ habit_id: id, date: event.date, count: 1 }]);
  }
  await other.call(`/${second.id}/events`, "DELETE", { date: event.date });
  assert.equal((await call()).data.entries[0].count, 1);
  assert.deepEqual((await other.call()).data.entries, []);
});

test("another user's habit ID cannot be read, checked in, undone, or deleted", async (t) => {
  const { create, call, asUser } = setup(t);
  const other = asUser("user-b");
  const { id } = (await create()).data;
  const event = { id: crypto.randomUUID(), date: "2025-01-02" };
  await call(`/${id}/events`, "POST", event);
  for (const [path, method, body] of [
    [`/${id}`, "GET"], [`/${id}`, "DELETE"],
    [`/${id}/events`, "POST", event], [`/${id}/events`, "DELETE", { date: event.date }],
  ]) {
    const denied = await other.call(path, method, body);
    assert.equal(denied.status, 404);
    const missing = await other.call(path.replace(id, crypto.randomUUID()), method, body);
    assert.deepEqual(denied, missing);
  }
  assert.equal((await call()).data.habits.length, 1);
  assert.equal((await call()).data.entries[0].count, 1);
});

test("identity cannot be supplied through headers, query strings, or request bodies", async (t) => {
  const { create, call, asUser, db } = setup(t);
  await create();
  const other = asUser("user-b");
  const created = await other.create({ owner_id: "user-a", accessUserId: "user-a", sub: "user-a" });
  const stored = await db.prepare("SELECT owner_id FROM user_habits WHERE id = ?").bind(created.data.id).first();
  assert.equal(stored.owner_id, "user-b");
  const result = await other.call("?owner_id=user-a", "GET", undefined, {
    "Cf-Access-Authenticated-User-Email": "user-a@example.com", "X-User-Id": "user-a",
  });
  assert.deepEqual(result.data.habits.map((habit) => habit.id), [created.data.id]);
  for (const ownerId of [null, "", "   ", 42]) {
    const unauthenticated = asUser(ownerId);
    assert.equal((await unauthenticated.call()).status, 403);
    assert.equal((await unauthenticated.create()).status, 403);
  }
  assert.equal((await call()).data.habits.length, 1);
});

test("deleting an owned habit leaves another user's habits and events unchanged", async (t) => {
  const { create, call, asUser } = setup(t);
  const other = asUser("user-b");
  const first = (await create()).data;
  const second = (await other.create()).data;
  const event = { id: crypto.randomUUID(), date: "2025-01-02" };
  await call(`/${first.id}/events`, "POST", event);
  await other.call(`/${second.id}/events`, "POST", event);
  await call(`/${first.id}`, "DELETE");
  assert.deepEqual((await call()).data, { habits: [], entries: [] });
  assert.equal((await other.call()).data.habits[0].id, second.id);
  assert.equal((await other.call()).data.entries[0].count, 1);
});

test("names are stored as text, not interpreted as SQL", async (t) => {
  const { call, create } = setup(t);
  const name = "<script>alert(1)</script>'; DROP TABLE habits; --";
  assert.equal((await create({ name })).status, 201);
  assert.equal((await call()).data.habits[0].name, name);
});
