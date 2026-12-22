import { expect, test, type Browser } from "@playwright/test";
import { acceptedQuote, call, stateFile, users } from "./api";

/** acceptedQuote: 철거 300,000 + 방수 440,000 → supply 740,000, total 814,000. */

async function pageAs(browser: Browser, state: string | null, url: string) {
  const context = await browser.newContext({
    storageState: state ?? { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto(url);
  return { page, close: () => context.close() };
}

test("an estimator drafts a change, a manager approves and sends it", async ({ browser }) => {
  const { quoteId } = await acceptedQuote(`변경고객${Date.now()}`);
  const author = await pageAs(browser, stateFile("estimator"), `/quotes/${quoteId}`);
  const mine = author.page.getByRole("region", { name: "계약 변경" });
  await expect(mine).toContainText("계약 총액 814,000원");

  await mine.getByRole("button", { name: "변경 견적 만들기" }).click();
  await expect(mine.getByLabel("제목")).toBeFocused();
  await mine.getByLabel("제목").fill("욕실 추가 공사");
  await mine.getByLabel("1행 공종").fill("방수");
  await mine.getByLabel("1행 금액").fill("200,000");
  await mine.getByLabel("2행 공종").fill("전기");
  await mine.getByLabel("2행 금액").fill("100,000");
  const preview = mine.getByRole("group", { name: "변경 후 금액" });
  // 740,000 + 300,000 = 1,040,000 + 10% VAT.
  await expect(preview).toContainText("+330,000원");
  await expect(preview).toContainText("1,144,000원");
  await mine.getByRole("button", { name: "저장" }).click();

  const change = mine.locator('[data-change="1"]');
  await expect(change).toContainText("작성중");
  await expect(change).toContainText("+330,000원");
  await expect(change).toContainText("1,144,000원");
  // An unsaved edit holds back the submit.
  await change.getByLabel("제목").fill("욕실 변경");
  await expect(change.getByRole("button", { name: "변경 1 승인 요청" })).toBeDisabled();
  await change.getByRole("button", { name: "저장" }).click();
  await change.getByRole("button", { name: "변경 1 승인 요청" }).click();
  await expect(change).toContainText("내부검토");
  await expect(change).toContainText("욕실 변경");
  await author.close();

  const boss = await pageAs(browser, stateFile("manager"), `/quotes/${quoteId}`);
  const theirs = boss.page.getByRole("region", { name: "계약 변경" }).locator('[data-change="1"]');
  await theirs.getByRole("button", { name: "변경 1 승인", exact: true }).click();
  await expect(theirs).toContainText("발송대기");
  await theirs.getByRole("button", { name: "변경 1 고객에게 발송" }).click();
  await theirs.getByRole("button", { name: "발송하기" }).click();
  await expect(theirs).toContainText("고객검토");
  await expect(theirs).toContainText("고객이 받은 견적서 링크에서");
  // No new claim while the customer decides.
  const billing = boss.page.getByRole("region", { name: "기성 청구" });
  await expect(billing).toContainText("고객이 검토 중인 변경 견적이 있습니다");
  await expect(billing.getByRole("button", { name: "기성 청구 만들기" })).toHaveCount(0);
  await boss.close();
});

test("a rejected change goes back to its author with the reason", async ({ browser }) => {
  const { quoteId } = await acceptedQuote(`변경반려${Date.now()}`);
  const { estimatorToken } = users();
  const base = `/quotes/${quoteId}/versions/1/changes`;
  await call("POST", base, { title: "추가 공사", lines: [{ name: "방수", amount: 100_000 }] }, estimatorToken);
  await call("POST", `${base}/1/submit`, undefined, estimatorToken);

  const boss = await pageAs(browser, stateFile("manager"), `/quotes/${quoteId}`);
  const theirs = boss.page.locator('[data-change="1"]');
  await theirs.getByRole("button", { name: "변경 1 반려" }).click();
  await expect(theirs.getByLabel("변경 1 반려 사유")).toBeFocused();
  await theirs.getByLabel("변경 1 반려 사유").fill("단가 확인 필요");
  await theirs.getByRole("button", { name: "반려하기" }).click();
  await expect(theirs).toContainText("작성중");
  await boss.close();

  const author = await pageAs(browser, stateFile("estimator"), `/quotes/${quoteId}`);
  const mine = author.page.locator('[data-change="1"]');
  await expect(mine).toContainText("단가 확인 필요");
  await expect(mine.getByLabel("1행 금액")).toHaveValue("100,000");
  await author.close();
});
