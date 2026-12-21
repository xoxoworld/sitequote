import { defineConfig, devices } from "@playwright/test";

const CI = !!process.env.CI;
// Shared by the API and the fake billing service (stage 10).
const BILLING_SECRET = "e2e-billing-secret-of-32-characters-x";
const WEB_PROXY_SECRET =
  process.env.WEB_PROXY_SECRET ?? "e2e-web-proxy-secret-of-32-characters";

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  // The specs share one company; each test makes its own request and quote.
  fullyParallel: false,
  workers: 1,
  forbidOnly: CI,
  retries: 0,
  reporter: CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:3000",
    viewport: { width: 1280, height: 800 },
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      // PW_CHANNEL=chrome runs the installed Chrome (for machines that block the downloaded browser).
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        channel: process.env.PW_CHANNEL,
      },
    },
  ],
  webServer: [
    {
      // Stands in for the Toss API (payments need no network and no real keys).
      command: "node apps/api/test/fake-toss.mjs",
      cwd: "../..",
      port: 4010,
      env: { FAKE_TOSS_PORT: "4010" },
      reuseExistingServer: !CI,
      timeout: 30_000,
    },
    {
      // Stands in for the billing service, with the same signature check.
      command: "node apps/api/test/fake-billing.mjs",
      cwd: "../..",
      port: 4020,
      env: { FAKE_BILLING_PORT: "4020", FAKE_BILLING_SECRET: BILLING_SECRET },
      reuseExistingServer: !CI,
      timeout: 30_000,
    },
    {
      command: "npm run start:prod -w apps/api",
      cwd: "../..",
      url: "http://localhost:4000/v1/health/ready",
      env: {
        PORT: "4000",
        SIGNUP_ENABLED: "true",
        // The demo company lives beside the company of each run.
        DEMO_ENABLED: "true",
        WEB_PROXY_SECRET,
        LINK_SECRET:
          process.env.LINK_SECRET ??
          "e2e-link-secret-of-at-least-32-characters",
        MAIL_DRIVER: "log",
        // PDFs go to the local SeaweedFS (docker compose / the CI step) under their own prefix.
        STORAGE_PREFIX: "e2e/",
        // Test keys against the fake Toss (it listens on 127.0.0.1 only).
        TOSS_CLIENT_KEY: "test_ck_e2e",
        TOSS_SECRET_KEY: "test_sk_e2e",
        TOSS_API_URL: "http://127.0.0.1:4010",
        BILLING_URL: "http://127.0.0.1:4020",
        BILLING_HMAC_SECRET: BILLING_SECRET,
      },
      reuseExistingServer: !CI,
      timeout: 60_000,
    },
    {
      command: "npm run start -w apps/web",
      cwd: "../..",
      url: "http://localhost:3000/login",
      env: {
        API_URL: "http://localhost:4000",
        API_PUBLIC_URL: "http://localhost:4000",
        WEB_PROXY_SECRET,
        DEMO_ENABLED: "true",
      },
      reuseExistingServer: !CI,
      timeout: 60_000,
    },
  ],
});
