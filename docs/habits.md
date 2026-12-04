# Habit tracker

Open `/habits`. It redirects to `/p/habits/` to use the existing Access login.
The API is at `/p/api/habits`. Both the app and API use the Access middleware.

## Use

- Create a habit with a name, target count, and day, week, or month period.
- For daily habits, select **Every day**, **Weekdays only** (Monday–Friday), or
  **Weekends only** (Saturday–Sunday). The target applies to each scheduled day.
  Check-ins are not permitted on rest days.
- Select **Check in** to add one event for today. Multiple events per day are allowed.
- Select a habit name to see its calendar and streak. Its ID appears in the URL
  as `/p/habits/?habit=<id>`. Copy that URL or the habit's link to open it later.
  Reload and browser Back/Forward keep the selection. A missing or deleted ID
  falls back to the first available habit.
- Select a past date to add a missed event or use **Undo one** to remove an event.
- **Delete habit** removes the habit and its history after confirmation.

The top banner shows the remaining target for the current calendar period.
Weeks start on Monday. Months start on the first day. These are not rolling periods.
Dates use the device's local calendar date and are stored without a time zone.
A streak counts consecutive periods in which the target was met. The summary
shows the current streak, best streak, and total number of periods at 100%.
For daily habits, streaks count consecutive scheduled days. Rest days do not
break a streak and are excluded from completion percentages. The recent history shows
up to 12 weekly summaries instead. Each week shows the number of days that met
the daily target, such as 7/7 days and 100%. Extra events on one day cannot cover
another day. The current week is marked **In progress**. Its percentage includes
today but excludes future days. Days before the habit was created are excluded.
Weekly and monthly habits keep their own period summaries. The current period
is last. Percentages stop at 100%; extra events do not carry over.
An unfinished current period does not break the previous streak until that period
ends. Adding or undoing an event recalculates the statistics from the saved history.

Each user has private habits and check-ins. The Access middleware verifies the
login token and passes its `sub` user ID to the API. The API uses that ID for
ownership checks on every read and write. It does not trust an email, user ID,
or owner field supplied by the browser. A link to another user's habit does not
grant access to it.

To allow another person to use the app, add their exact email address to the
Access application's Allow policy. They start with an empty habit list. There
is no shared-household view.

## Local demo

Use Node.js 24 and Docker, then run:

```sh
npm ci
npm run demo:habits
```

Open `http://localhost:8788/habits`.

The demo adds sample habits and history only when it creates the local database.
Changes persist in `.local/habits.sqlite`. To start without sample data, use
`npm run dev:habits` with a new database, or delete the sample habits in the app.
Set `HABITS_LOCAL_DB` to use a different local database file. The local server
uses the fixed user ID `local-demo-user`. Set `HABITS_LOCAL_USER` before starting
the server to test another identity against the same database. This setting is
only for local development; it cannot override production authentication.

The local server uses SQLite with the same schema and API code as D1. It is not
Cloudflare's runtime. It binds only to `127.0.0.1` and does not require login.
Do not expose it through a tunnel or deploy it. Production authentication is
unchanged. Stop the demo with Ctrl+C when started in a terminal.

## Production D1 setup

The databases are provisioned in the personal Cloudflare account. `wrangler.toml`
configures the `HABITS_DB` binding for the `craigmulligan-dot-com` Pages project:

- Production uses `habits`.
- Preview deployments use the separate `habits-preview` database.
- Local Wrangler development uses a local copy, not the remote database.

Use the personal account that owns this website, not a work account. Before
pushing a change that needs a new database migration, run:

```sh
npx wrangler whoami
npx wrangler d1 migrations apply HABITS_DB --remote --env production
npx wrangler d1 migrations apply HABITS_DB --remote --env preview
```

Push to `master` to deploy through the existing Pages Git integration. Pages
reads the bindings from `wrangler.toml`; do not configure them separately in the
dashboard. The build command remains `zola build`, with output in `public`.
Database migrations are not run by the build.

Migration `0002_user_habits.sql` deletes all original shared habits and check-ins.
It creates new owner-scoped tables with different names so older deployments
cannot read private data through their old queries. Apply it once, then deploy
the matching code immediately. The old API will be unavailable between these
steps. Do not roll back to code that predates this migration.

Migration `0003_habit_schedules.sql` adds weekday and weekend schedules. It keeps
all existing habits and check-ins. Existing habits use the **Every day** schedule.
Apply this migration to production and preview before deployment of the new API.

The local server also tracks and applies migrations once. Its first start after
this upgrade removes the original shared local demo data.

After deployment, check that login works at `/habits` and that a check-in persists
after reload. Direct requests to `website-4gi.pages.dev/p/api/habits` must return
HTTP 403. No production habit data or sample history is created by the build.

## Tests

```sh
npm test
npx playwright install chromium
npm run test:e2e
```

The browser tests use a separate database at `.local/habits-test.sqlite` and a
server on port 8790. They do not change the demo or production database.
The Functions bundle can also be checked with:

```sh
npx wrangler pages functions build --outdir /tmp/website-functions
```
