import { expect, test, type Page } from "@playwright/test";
import { call, quoteInReview, sentQuote, stateFile, users } from "./api";

const station = (page: Page) =>
  page
    .getByRole("list", { name: "진행 상태" })
    .locator('[aria-current="step"]');
const bell = (page: Page) => page.getByRole("button", { name: /^알림/ });
/** The newest notification in the open panel (older ones from other specs stay listed). */
const newest = (page: Page) =>
  page
    .getByRole("dialog", { name: "알림" })
    .getByRole("listitem")
    .first()
    .getByRole("button");
/** The specs share users: start each test with nothing unread. */
const readAll = (token: string) =>
  call("POST", "/notifications/read-all", undefined, token);
/** Opens a page and waits until its notification socket is joined. */
async function openLive(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("[data-connected]")).toBeVisible();
}

test.describe("as the estimator", () => {
  test.use({ storageState: stateFile("estimator") });

  test("the estimator sees the manager's approval live: badge, list item, page refresh", async ({
    page,
  }) => {
    await readAll(users().estimatorToken);
    const quoteId = await quoteInReview(`실시간${Date.now()}`);
    await openLive(page, `/quotes/${quoteId}`);
    await expect(station(page)).toHaveText("내부검토");

    await call(
      "POST",
      `/quotes/${quoteId}/versions/1/approve`,
      undefined,
      users().managerToken,
    );
    await expect(bell(page)).toHaveAccessibleName("알림, 안 읽음 1개");
    await expect(station(page)).toHaveText("발송대기");
    await bell(page).click();
    await expect(newest(page)).toHaveText(
      /^이팀장님이 Q-\d{4}-\d{4} 1판을 승인했습니다/,
    );
  });

  test("a customer decision reaches the author; clicking it opens the quote and clears the badge", async ({
    page,
  }) => {
    const { quoteId, link } = await sentQuote(`결정알림${Date.now()}`);
    await readAll(users().estimatorToken);
    await openLive(page, "/quotes");

    await call("POST", `/public/links/${link.split("/").pop()}/accept`, {});
    await expect(bell(page)).toHaveAccessibleName("알림, 안 읽음 1개");
    await bell(page).click();
    await expect(newest(page)).toHaveText(
      /승인했습니다\. 계약이 확정되었습니다\./,
    );
    await newest(page).click();
    await page.waitForURL(new RegExp(`/quotes/${quoteId}\\?v=1$`));
    await expect(station(page)).toHaveText("계약확정");
    await expect(bell(page)).toHaveAccessibleName("알림");
  });
});

test.describe("as the manager", () => {
  test.use({ storageState: stateFile("manager") });

  test("read-all clears the badge", async ({ page }) => {
    await readAll(users().managerToken);
    await openLive(page, "/quotes");
    await quoteInReview(`모두읽음${Date.now()}`);
    await expect(bell(page)).toHaveAccessibleName("알림, 안 읽음 1개");
    await bell(page).click();
    await page.getByRole("button", { name: "모두 읽음" }).click();
    await expect(bell(page)).toHaveAccessibleName("알림");
  });
});
