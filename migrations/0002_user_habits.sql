-- Delete the original shared data. New table names also prevent older deployments
-- from accessing private habits with their unscoped queries.
DROP TABLE habit_events;
DROP TABLE habits;

CREATE TABLE user_habits (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL CHECK (length(trim(owner_id)) > 0),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  period TEXT NOT NULL CHECK (period IN ('day', 'week', 'month')),
  target INTEGER NOT NULL CHECK (target BETWEEN 1 AND 100),
  created_on TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX user_habits_by_owner ON user_habits(owner_id, created_at, id);

CREATE TABLE user_habit_events (
  id TEXT NOT NULL,
  habit_id TEXT NOT NULL REFERENCES user_habits(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (habit_id, id)
);

CREATE INDEX user_habit_events_by_habit_date
  ON user_habit_events(habit_id, date, created_at);
