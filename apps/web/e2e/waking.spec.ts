import { expect, test } from "@playwright/test";

test("a sleeping server: the page says so and goes on by itself once it is awake", async ({
  page,
}) => {
  let awake = false;
  await page.route("**/wake/status", (route) =>
    route.fulfill({ json: { awake } }),
  );
  await page.goto("/wake?next=%2Flogin");
  await expect(
    page.getByText("서버를 깨우는 중입니다. 최대 1분 정도 걸립니다."),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/wake/);
  awake = true;
  await expect(page).toHaveURL(/\/login$/);
});

test("the waiting page never leads to another site", async ({ page }) => {
  await page.goto("/wake?next=%2F%2Fevil.example");
  await expect(page).toHaveURL(/^http:\/\/localhost:3000\/login/);
});
