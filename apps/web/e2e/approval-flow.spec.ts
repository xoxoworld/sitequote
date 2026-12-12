import { expect, test, type Page } from "@playwright/test";
import { quoteInReview, stateFile } from "./api";

const estimator = stateFile("estimator");
const manager = stateFile("manager");
const station = (page: Page) => page.getByRole("list", { name: "진행 상태" }).locator('[aria-current="step"]');

test.describe("as the estimator", () => {
  test.use({ storageState: estimator });

  test("estimator builds and submits a quote; manager approves; estimator starts version 2", async ({ page, browser }) => {
    const customer = `고객${Date.now()}`;
    await page.goto("/requests/new");
    await page.getByLabel("고객 이름").fill(customer);
    await page.getByLabel("전화번호").fill("010 1234 5678");
    await page.getByLabel("공사 지역").fill("서울 강남구");
    await page.getByLabel("공사 분야").fill("리모델링");
    await page.getByLabel("공사 내용").fill("30평 아파트 욕실 두 곳 리모델링");
    await page.getByRole("button", { name: "등록" }).click();
    await expect(page.getByText("010-1234-5678")).toBeVisible();

    await page.getByRole("button", { name: "견적서 만들기" }).click();
    await page.waitForURL(/\/quotes\/[0-9a-f-]{36}/);
    const quoteUrl = page.url();
    await page.getByLabel("1행 공종").fill("철거");
    await page.getByLabel("1행 단위").fill("식");
    await page.getByLabel("1행 수량").fill("1");
    await page.getByLabel("1행 단가").fill("1,200,000");
    await page.getByLabel("2행 공종").fill("타일");
    await page.getByLabel("2행 단위").fill("m²");
    await page.getByLabel("2행 수량").fill("12.5");
    await page.getByLabel("2행 단가").fill("45,000");
    await expect(page.getByText("1,938,750원")).toBeVisible();

    await page.getByRole("button", { name: "저장" }).click();
    await expect(page.getByText("저장했습니다.")).toBeVisible();
    await page.getByRole("button", { name: "승인 요청" }).click();
    await expect(station(page)).toHaveText("내부검토");

    const managerContext = await browser.newContext({ storageState: manager });
    const managerPage = await managerContext.newPage();
    await managerPage.goto(quoteUrl);
    await managerPage.getByRole("button", { name: "승인", exact: true }).click();
    await expect(station(managerPage)).toHaveText("발송대기");
    await managerContext.close();

    await page.reload();
    await expect(station(page)).toHaveText("발송대기");
    await page.getByRole("button", { name: "새 버전 만들기" }).click();
    await expect(page.getByRole("link", { name: "2판" })).toBeVisible();
    await expect(page.getByLabel("2행 공종")).toHaveValue("타일");
  });

  test("an estimator sees no approve button", async ({ page }) => {
    const quoteId = await quoteInReview(`검토${Date.now()}`);
    await page.goto(`/quotes/${quoteId}`);
    await expect(station(page)).toHaveText("내부검토");
    await expect(page.getByRole("button", { name: "승인", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "반려" })).toHaveCount(0);
  });
});

test.describe("unsaved rows", () => {
  test.use({ storageState: estimator });

  test("승인 요청 waits until typed rows are saved", async ({ page }) => {
    const quoteId = await quoteInReview(`미저장${Date.now()}`, false);
    await page.goto(`/quotes/${quoteId}`);
    const submit = page.getByRole("button", { name: "승인 요청" });
    await expect(submit).toBeEnabled();

    await page.getByLabel("1행 수량").fill("9");
    await expect(submit).toBeDisabled();
    await expect(page.getByText("저장하지 않은 변경이 있습니다. 저장한 뒤 승인 요청하세요.")).toBeVisible();

    await page.getByRole("button", { name: "저장" }).click();
    await expect(page.getByText("저장했습니다.")).toBeVisible();
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(station(page)).toHaveText("내부검토");
    await expect(page.getByRole("cell", { name: "9", exact: true })).toBeVisible();
  });
});

test.describe("as the manager", () => {
  test.use({ storageState: manager });

  test("rejecting with a reason returns the version to its author", async ({ page, browser }) => {
    const quoteId = await quoteInReview(`반려${Date.now()}`);
    await page.goto(`/quotes/${quoteId}`);
    await page.getByRole("button", { name: "반려" }).click();
    await page.getByLabel("반려 사유").fill("타일 단가 재확인 필요");
    await page.getByRole("button", { name: "반려하기" }).click();
    await expect(station(page)).toHaveText("작성중");

    const authorContext = await browser.newContext({ storageState: estimator });
    const author = await authorContext.newPage();
    await author.goto(`/quotes/${quoteId}`);
    await expect(author.getByText("타일 단가 재확인 필요")).toBeVisible();
    await expect(author.getByLabel("1행 공종")).toHaveValue("방수");
    await authorContext.close();
  });

  test("approving in a stale tab shows 다른 사람이 먼저 처리했습니다", async ({ context }) => {
    const quoteId = await quoteInReview(`동시${Date.now()}`);
    const first = await context.newPage();
    const stale = await context.newPage();
    await first.goto(`/quotes/${quoteId}`);
    await stale.goto(`/quotes/${quoteId}`);
    await expect(stale.getByRole("button", { name: "승인", exact: true })).toBeVisible();

    await first.getByRole("button", { name: "승인", exact: true }).click();
    await expect(station(first)).toHaveText("발송대기");

    await stale.getByRole("button", { name: "승인", exact: true }).click();
    await expect(stale.getByText("다른 사람이 먼저 처리했습니다. 화면을 새로 고쳤습니다.")).toBeVisible();
    await expect(station(stale)).toHaveText("발송대기");
  });
});
