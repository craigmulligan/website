-- Existing habits keep their current schedule.
ALTER TABLE user_habits ADD COLUMN schedule TEXT NOT NULL DEFAULT 'everyday'
  CHECK (schedule IN ('everyday', 'weekdays', 'weekends')
    AND (period = 'day' OR schedule = 'everyday'));
