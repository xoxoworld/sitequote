import { expect, test, type Page } from "@playwright/test";
import { PASSWORD, users } from "./api";

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호").fill(password);
  await page.getByRole("button", { name: "로그인" }).click();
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
