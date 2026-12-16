import { expect, test, type Page } from "@playwright/test";
import { call, PASSWORD, quoteInReview, users } from "./api";

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button", { name: "로그인" }).click();
}

/**
 * Waits until the notification bell is joined and its first unread recount is back. That
 * recount runs with the session of the moment, so revoking before it lands would send the page
 * to /login on its own, before the step under test.
 */
async function bellSettled(page: Page, recount: Promise<unknown>) {
  await expect(page.locator("[data-connected]")).toBeVisible();
  await recount;
}

/** The bell's recount: a Server Action posted from the page at `path` (not the login form). */
function nextRecount(page: Page, path: string) {
  return page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      !!r.request().headers()["next-action"] &&
      new URL(r.url()).pathname === path,
  );
}

/** An unsigned token whose exp is an hour ago: only its exp is read before refreshing. */
function expiredToken(): string {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${part({ alg: "HS256" })}.${part({ sub: "x", exp: Math.floor(Date.now() / 1000) - 3600 })}.sig`;
}

test("an unauthenticated visit to /quotes lands on /login and returns after sign-in", async ({ page }) => {
  await page.goto("/quotes");
  await expect(page).toHaveURL(/\/login\?next=%2Fquotes$/);
  await signIn(page, users().owner);
  await expect(page).toHaveURL(/\/quotes$/);
  await expect(page.getByRole("heading", { name: "견적서" })).toBeVisible();
});

test("a wrong password shows the error", async ({ page }) => {
  await page.goto("/login");
  // The manager's address: the sign-in limit counts per email, and the owner signs in in the other tests.
  await signIn(page, users().manager, "not the password");
  await expect(page.getByText("이메일 또는 비밀번호가 맞지 않습니다.")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("an expired access cookie is refreshed silently", async ({ page, context }) => {
  await page.goto("/login");
  await signIn(page, users().owner);
  await expect(page).toHaveURL(/\/requests$/);

  const expired = expiredToken();
  await context.addCookies([{ name: "sq_access", value: expired, domain: "localhost", path: "/" }]);
  await page.goto("/quotes");
  await expect(page).toHaveURL(/\/quotes$/);
  await expect(page.getByText("김대표")).toBeVisible();
  const access = (await context.cookies()).find((c) => c.name === "sq_access");
  expect(access?.value).toBeTruthy();
  expect(access?.value).not.toBe(expired);
});

test("next=//evil.example lands on /requests", async ({ page }) => {
  await page.goto("/login?next=//evil.example");
  await signIn(page, users().owner);
  await expect(page).toHaveURL("http://localhost:3000/requests");
});

test("a revoked session goes to /login once, from a page or a button, and sign-in returns to the page", async ({ page, context }) => {
  const { manager } = users();
  const tokens = await call<{ accessToken: string; refreshToken: string }>("POST", "/auth/token", {
    email: manager,
    password: PASSWORD,
  });
  await context.addCookies([
    { name: "sq_access", value: tokens.accessToken, domain: "localhost", path: "/" },
    { name: "sq_refresh", value: tokens.refreshToken, domain: "localhost", path: "/" },
  ]);
  const quoteId = await quoteInReview(`폐기${Date.now()}`);
  let recount = nextRecount(page, `/quotes/${quoteId}`);
  await page.goto(`/quotes/${quoteId}`);
  await expect(page.getByRole("button", { name: "승인", exact: true })).toBeVisible();

  const revokeCurrent = async () => {
    const refresh = (await context.cookies()).find((c) => c.name === "sq_refresh")!.value;
    await call("POST", "/auth/token/revoke", { refreshToken: refresh });
    await context.addCookies([{ name: "sq_access", value: expiredToken(), domain: "localhost", path: "/" }]);
  };

  // A button press with a revoked session.
  await bellSettled(page, recount);
  await revokeCurrent();
  await page.getByRole("button", { name: "승인", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/login\\?next=%2Fquotes%2F${quoteId}`));
  recount = nextRecount(page, `/quotes/${quoteId}`);
  await signIn(page, manager);
  await expect(page).toHaveURL(new RegExp(`/quotes/${quoteId}$`));
  await expect(page.getByRole("button", { name: "승인", exact: true })).toBeVisible();

  // A page load with a revoked session: one redirect, no loop.
  await bellSettled(page, recount);
  await revokeCurrent();
  const response = await page.goto("/quotes");
  await expect(page).toHaveURL(/\/login\?next=%2Fquotes$/);
  expect(response?.request().redirectedFrom()?.redirectedFrom() ?? null).toBeNull();
  await expect(page.getByRole("button", { name: "로그인" })).toBeVisible();
});
