import { isDate, isScheduledDay } from "../static/p/habits/model.js";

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

export async function handleHabitsRequest({ request, env, data }) {
  const ownerId = data?.accessUserId;
  if (typeof ownerId !== "string" || !ownerId.trim()) {
    return json({ error: "Sign in to access your habits." }, 403);
  }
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
        db.prepare(`SELECT id, name, period, target, schedule, created_on, created_at FROM user_habits
                    WHERE owner_id = ? ORDER BY created_at, id`).bind(ownerId),
        db.prepare(`SELECT e.habit_id, e.date, COUNT(*) AS count FROM user_habit_events e
                    JOIN user_habits h ON h.id = e.habit_id WHERE h.owner_id = ?
                    GROUP BY e.habit_id, e.date ORDER BY e.date`).bind(ownerId),
      ]);
      return json({ habits: habits.results, entries: entries.results });
    }

    if (!id && request.method === "POST") {
      const { name, period, target, date, schedule = "everyday" } = await body(request);
      if (typeof name !== "string" || !name.trim() || name.trim().length > 80) {
        throw new InputError("Use a habit name between 1 and 80 characters.");
      }
      if (!["day", "week", "month"].includes(period)) throw new InputError("Choose day, week, or month.");
      if (!Number.isInteger(target) || target < 1 || target > 100) throw new InputError("Choose a target from 1 to 100.");
      if (!["everyday", "weekdays", "weekends"].includes(schedule)) throw new InputError("Choose every day, weekdays, or weekends.");
      if (period !== "day" && schedule !== "everyday") throw new InputError("Weekday and weekend schedules require a daily target.");
      requireDate(date);
      const habitId = crypto.randomUUID();
      await db.prepare("INSERT INTO user_habits (id, owner_id, name, period, target, created_on, schedule) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(habitId, ownerId, name.trim(), period, target, date, schedule).run();
      return json({ id: habitId }, 201);
    }

    if (id) {
      const habit = await db.prepare("SELECT * FROM user_habits WHERE id = ? AND owner_id = ?").bind(id, ownerId).first();
      if (!habit) return json({ error: "Habit not found. Refresh the page." }, 404);
      if (!action && request.method === "DELETE") {
        await db.prepare("DELETE FROM user_habits WHERE id = ? AND owner_id = ?").bind(id, ownerId).run();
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
          if (!isScheduledDay(habit, data.date)) throw new InputError("This date is a rest day for this habit.");
          if (typeof data.id !== "string" || !uuid.test(data.id)) throw new InputError("A valid event ID is required.");
          // Event IDs are idempotent within an owned habit, not shared across users.
          const existing = await db.prepare(`SELECT e.date FROM user_habit_events e
            JOIN user_habits h ON h.id = e.habit_id
            WHERE e.habit_id = ? AND e.id = ? AND h.owner_id = ?`).bind(id, data.id, ownerId).first();
          if (existing && existing.date !== data.date) {
            return json({ error: "Event ID already used." }, 409);
          }
          await db.prepare(`INSERT INTO user_habit_events (id, habit_id, date)
            SELECT ?, id, ? FROM user_habits WHERE id = ? AND owner_id = ?
            ON CONFLICT(habit_id, id) DO NOTHING`)
            .bind(data.id, data.date, id, ownerId).run();
          return json({ ok: true }, 201);
        }
        await db.prepare(`DELETE FROM user_habit_events WHERE habit_id = ? AND id = (
          SELECT e.id FROM user_habit_events e JOIN user_habits h ON h.id = e.habit_id
          WHERE e.habit_id = ? AND e.date = ? AND h.owner_id = ?
          ORDER BY e.created_at DESC, e.id DESC LIMIT 1
        )`).bind(id, id, data.date, ownerId).run();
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
