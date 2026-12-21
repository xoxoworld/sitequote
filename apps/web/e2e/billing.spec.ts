import { expect, test, type Browser } from "@playwright/test";
import { acceptedQuote, call, stateFile, users } from "./api";

const manager = stateFile("manager");

/** The customer has no account: a fresh browser without cookies. */
async function customerPage(browser: Browser, link: string) {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto(link);
  return { page, close: () => context.close() };
}

/** Finishes the quote's first step (철거, 300,000 won) through the API. */
async function finishDemolition(quoteId: string) {
  const { steps } = await call<{ steps: { id: string; name: string }[] }>(
    "GET",
    `/quotes/${quoteId}/progress`,
    undefined,
    users().managerToken,
  );
  const demolition = steps.find((s) => s.name === "철거")!;
  await call(
    "PATCH",
    `/progress/steps/${demolition.id}`,
    { status: "done" },
    users().estimatorToken,
  );
}

test.describe("progress billing", () => {
  test.use({ storageState: manager });

  test("a manager bills progress, the customer sees the round, and marking it paid shows on both", async ({
    page,
    browser,
  }) => {
    const { quoteId, link } = await acceptedQuote(`기성고객${Date.now()}`);
    await finishDemolition(quoteId);
    await page.goto(`/quotes/${quoteId}`);
    const section = page.getByRole("region", { name: "기성 청구" });
    await expect(section.getByText("아직 청구한 회차가 없습니다.")).toBeVisible();

    await section.getByRole("button", { name: "기성 청구 만들기" }).click();
    await expect(section.getByText("현재 진행률로 청구합니다. 만들까요?")).toBeVisible();
    // Keyboard users land on the confirm, not on the page body.
    await expect(section.getByRole("button", { name: "청구 만들기", exact: true })).toBeFocused();
    await section.getByRole("button", { name: "청구 만들기" }).click();
    const round = section.locator('[data-round="1"]');
    // 철거 300,000 at 100% + 10% VAT; no deposit paid.
    await expect(round).toContainText("청구액 330,000원");
    await expect(round).toContainText("발행됨");

    const customer = await customerPage(browser, link);
    const theirs = customer.page.getByRole("region", { name: "기성 청구" });
    await expect(theirs.locator('[data-round="1"]')).toContainText("입금 대기");
    await theirs.getByText("1회차").click();
    await expect(theirs.getByRole("cell", { name: "철거" })).toBeVisible();

    await round.getByRole("button", { name: "1회차 입금 확인" }).click();
    await expect(round).toContainText("입금 완료");
    await customer.page.reload();
    await expect(theirs.locator('[data-round="1"]')).toContainText("입금 완료");
    await customer.close();
  });

  test("the latest round can be canceled with a reason, which the customer never sees", async ({
    page,
    browser,
  }) => {
    const { quoteId, link } = await acceptedQuote(`기성취소${Date.now()}`);
    await finishDemolition(quoteId);
    await page.goto(`/quotes/${quoteId}`);
    const section = page.getByRole("region", { name: "기성 청구" });
    await section.getByRole("button", { name: "기성 청구 만들기" }).click();
    await section.getByRole("button", { name: "청구 만들기" }).click();
    const round = section.locator('[data-round="1"]');
    await expect(round).toContainText("발행됨");

    await round.getByRole("button", { name: "1회차 취소", exact: true }).click();
    await expect(round.getByLabel("1회차 취소 사유")).toBeFocused();
    await round.getByLabel("1회차 취소 사유").fill("진행률 착오");
    await round.getByRole("button", { name: "취소하기" }).click();
    await expect(round).toContainText("취소됨");
    await round.getByText("1회차").click();
    await expect(round).toContainText("취소 사유: 진행률 착오");

    const customer = await customerPage(browser, link);
    await expect(customer.page.getByText("진행률 착오")).toHaveCount(0);
    await expect(customer.page.getByRole("region", { name: "기성 청구" })).toHaveCount(0);
    await customer.close();
  });
});
