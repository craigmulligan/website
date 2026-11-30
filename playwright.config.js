import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  use: { baseURL: "http://localhost:8790", browserName: "chromium" },
  webServer: {
    command: "node scripts/dev-habits.js",
    url: "http://localhost:8790/p/habits/",
    env: { PORT: "8790", HABITS_LOCAL_DB: ".local/habits-test.sqlite" },
    reuseExistingServer: false,
  },
});
