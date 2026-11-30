import { isDate } from "../static/p/habits/model.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { "Cache-Control": "no-store" },
});

class InputError extends Error {}

async function body(request) {
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") {
    throw new InputError("Send JSON data.");
  }
  const text = await request.text();
  if (text.length > 4096) throw new InputError("Request is too large.");
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new InputError("Invalid JSON data.");
  }
}

function requireDate(date) {
  if (!isDate(date) || date < "2000-01-01" || date > "9998-12-31") {
    throw new InputError("Choose a valid date from 2000 onwards.");
  }
}

export async function handleHabitsRequest({ request, env }) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "").split("/").slice(3);
  const [resource, id, action] = path;
  if (resource !== "habits" || path.length > 3 || (id && !uuid.test(id)) || (action && action !== "events")) {
    return json({ error: "Not found." }, 404);
  }

  // Access authenticates users; this check prevents cross-site writes using their session.
  if (request.method !== "GET" && request.headers.get("Origin") !== url.origin) {
    return json({ error: "Cross-site requests are not allowed." }, 403);
  }
  if (!env.HABITS_DB) return json({ error: "The HABITS_DB database binding is missing." }, 503);
  const db = env.HABITS_DB;

  try {
    if (!id && request.method === "GET") {
      const [habits, entries] = await db.batch([
        db.prepare("SELECT * FROM habits ORDER BY created_at, id"),
        db.prepare(`SELECT habit_id, date, COUNT(*) AS count FROM habit_events
                    GROUP BY habit_id, date ORDER BY date`),
      ]);
      return json({ habits: habits.results, entries: entries.results });
    }

    if (!id && request.method === "POST") {
      const { name, period, target, date } = await body(request);
      if (typeof name !== "string" || !name.trim() || name.trim().length > 80) {
        throw new InputError("Use a habit name between 1 and 80 characters.");
      }
      if (!["day", "week", "month"].includes(period)) throw new InputError("Choose day, week, or month.");
      if (!Number.isInteger(target) || target < 1 || target > 100) throw new InputError("Choose a target from 1 to 100.");
      requireDate(date);
      const habitId = crypto.randomUUID();
      await db.prepare("INSERT INTO habits (id, name, period, target, created_on) VALUES (?, ?, ?, ?, ?)")
        .bind(habitId, name.trim(), period, target, date).run();
      return json({ id: habitId }, 201);
    }

    if (id) {
      const habit = await db.prepare("SELECT * FROM habits WHERE id = ?").bind(id).first();
      if (!habit) return json({ error: "Habit not found. Refresh the page." }, 404);
      if (!action && request.method === "DELETE") {
        await db.prepare("DELETE FROM habits WHERE id = ?").bind(id).run();
        return json({ ok: true });
      }
      if (action === "events" && ["POST", "DELETE"].includes(request.method)) {
        const data = await body(request);
        requireDate(data.date);
        if (data.date < habit.created_on) throw new InputError("This date is before the habit was created.");
        if (data.date > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) {
          throw new InputError("You cannot check in for a future date.");
        }
        if (request.method === "POST") {
          if (typeof data.id !== "string" || !uuid.test(data.id)) throw new InputError("A valid event ID is required.");
          // A repeated request with the same ID must not create another check-in.
          const existing = await db.prepare("SELECT habit_id, date FROM habit_events WHERE id = ?").bind(data.id).first();
          if (existing && (existing.habit_id !== id || existing.date !== data.date)) {
            return json({ error: "Event ID already used." }, 409);
          }
          await db.prepare("INSERT INTO habit_events (id, habit_id, date) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING")
            .bind(data.id, id, data.date).run();
          return json({ ok: true }, 201);
        }
        await db.prepare(`DELETE FROM habit_events WHERE id = (
          SELECT id FROM habit_events WHERE habit_id = ? AND date = ?
          ORDER BY created_at DESC, id DESC LIMIT 1
        )`).bind(id, data.date).run();
        return json({ ok: true });
      }
    }
    return json({ error: "Method not allowed." }, 405);
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, 400);
    console.error("Habit database request failed:", error);
    return json({ error: "Could not access the habit database. Please try again." }, 500);
  }
}
