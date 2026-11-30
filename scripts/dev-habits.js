// This server has no authentication. Never deploy it or bind it to a public interface.
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./sqlite-d1.js";
import { handleHabitsRequest } from "../lib/habits-api.js";
import { localToday, shiftDay } from "../static/p/habits/model.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(root, "public");
if (!existsSync(resolve(output, "p/habits/index.html"))) {
  throw new Error("Build the site first with make build.");
}
const databasePath = resolve(root, process.env.HABITS_LOCAL_DB || ".local/habits.sqlite");
const fresh = !existsSync(databasePath);
await mkdir(dirname(databasePath), { recursive: true });
const db = openDatabase(databasePath);
// This identity is fixed by the local server, never taken from a request header.
const localUserId = process.env.HABITS_LOCAL_USER || "local-demo-user";

if (fresh && process.argv.includes("--seed")) {
  const today = localToday();
  const first = shiftDay(today, -65);
  for (const [name, period, target] of [["Read", "day", 1], ["Move", "week", 3], ["Call home", "month", 2]]) {
    const id = crypto.randomUUID();
    await db.prepare("INSERT INTO user_habits (id, owner_id, name, period, target, created_on) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, localUserId, name, period, target, first).run();
    for (let offset = -65; offset < 0; offset++) {
      const include = period === "day" ? offset % 11 !== 0 : period === "week" ? offset % 2 === 0 : offset % 12 === 0;
      if (include) await db.prepare("INSERT INTO user_habit_events (id, habit_id, date) VALUES (?, ?, ?)")
        .bind(crypto.randomUUID(), id, shiftDay(today, offset)).run();
    }
  }
}

const port = Number(process.env.PORT || 8788);
const origin = `http://localhost:${port}`;
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".webp": "image/webp", ".png": "image/png" };
const server = createServer(async (incoming, outgoing) => {
  try {
    // Reject DNS rebinding and cross-site writes to this unauthenticated local server.
    if (![new URL(origin).host, `127.0.0.1:${port}`].includes(incoming.headers.host)) {
      outgoing.writeHead(403).end("Local requests only.");
      return;
    }
    const url = new URL(incoming.url, `http://${incoming.headers.host}`);
    let response;
    if (url.pathname.startsWith("/p/api/")) {
      const chunks = [];
      let size = 0;
      for await (const chunk of incoming) {
        size += chunk.length;
        if (size > 4096) { outgoing.writeHead(413).end("Request too large."); return; }
        chunks.push(chunk);
      }
      const request = new Request(url, {
        method: incoming.method,
        headers: incoming.headers,
        body: ["GET", "HEAD"].includes(incoming.method) ? undefined : Buffer.concat(chunks),
      });
      response = await handleHabitsRequest({ request, env: { HABITS_DB: db }, data: { accessUserId: localUserId } });
    } else if (["/", "/habits", "/habits/"].includes(url.pathname)) {
      response = new Response(null, { status: 302, headers: { Location: `/p/habits/${url.search}` } });
    } else if (!["GET", "HEAD"].includes(incoming.method)) {
      response = new Response("Method not allowed", { status: 405 });
    } else {
      let path = resolve(output, `.${decodeURIComponent(url.pathname)}`);
      if (!path.startsWith(`${output}${sep}`)) {
        response = new Response("Not found", { status: 404 });
      } else {
        if ((await stat(path)).isDirectory()) path = resolve(path, "index.html");
        response = new Response(await readFile(path), { headers: { "Content-Type": types[extname(path)] || "application/octet-stream" } });
      }
    }
    outgoing.writeHead(response.status, { ...Object.fromEntries(response.headers), "Cache-Control": "no-store" });
    outgoing.end(incoming.method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    if (error.code !== "ENOENT") console.error(error);
    outgoing.writeHead(error.code === "ENOENT" ? 404 : 500).end(error.code === "ENOENT" ? "Not found" : "Local server error");
  }
});
server.listen(port, "127.0.0.1", () => {
  console.log(`Habit demo: ${origin}/habits`);
  console.log(`Local database: ${databasePath}`);
  console.log(`Local user: ${localUserId}`);
  console.log("Login is disabled in this localhost-only server. Production authentication is unchanged.");
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => { db.close(); process.exit(0); }));
