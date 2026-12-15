import { expect, test, type Page } from "@playwright/test";
import { call, readyToSend, sentQuote, stateFile, users } from "./api";

const manager = stateFile("manager");
const estimator = stateFile("estimator");
const station = (page: Page) => page.getByRole("list", { name: "진행 상태" }).locator('[aria-current="step"]');

/** Reloads until the accepted quote's PDF link shows (the queue renders it). */
async function waitForPdfLink(page: Page, name: string) {
  const link = page.getByRole("link", { name });
  await expect(async () => {
    await page.reload();
    await expect(link).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return link;
}

/** The first bytes of a download, fetched with the page's own cookies. */
async function pdfHead(page: Page, href: string) {
  const res = await page.request.get(href);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  return (await res.body()).subarray(0, 5).toString();
}

test.describe("the customer link", () => {
  test.use({ storageState: manager });

  test("manager sends without email, copies the link, the customer accepts with a double click, and both download the PDF", async ({
    page,
    browser,
  }) => {
    const quoteId = await readyToSend(`승인고객${Date.now()}`);
    await page.goto(`/quotes/${quoteId}`);
    await page.getByRole("button", { name: "고객에게 발송" }).click();
    await page.getByRole("button", { name: "링크 발급하고 보내기" }).click();
    await expect(page.getByText("이메일이 없어 메일은 보내지 않았습니다.", { exact: false })).toBeVisible();
    const linkUrl = await page.getByLabel("고객 링크").inputValue();
    expect(linkUrl).toMatch(/\/q\/[A-Za-z0-9_-]{43}$/);
    await expect(station(page)).toHaveText("고객검토");

    // The customer has no account: a fresh browser without cookies.
    const customer = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const customerPage = await customer.newPage();
    await customerPage.goto(linkUrl);
    await expect(customerPage.getByRole("heading", { name: "견적서", level: 1 })).toBeVisible();
    await customerPage.getByRole("button", { name: "승인", exact: true }).click();
    await customerPage.getByRole("button", { name: "승인하고 계약 확정" }).dblclick();
    await expect(customerPage.getByText("승인하셨습니다. 계약이 확정되었습니다.", { exact: false })).toBeVisible();
    await expect(customerPage.locator("p.error")).toHaveCount(0);
    const customerPdf = await waitForPdfLink(customerPage, "견적서 PDF 내려받기");
    expect(await pdfHead(customerPage, (await customerPdf.getAttribute("href"))!)).toBe("%PDF-");
    await customer.close();

    await page.reload();
    await expect(station(page)).toHaveText("계약확정");
    await expect(page.getByText("고객검토 → 계약확정")).toHaveCount(1);
    const staffPdf = await waitForPdfLink(page, "PDF 내려받기");
    expect(await pdfHead(page, (await staffPdf.getAttribute("href"))!)).toBe("%PDF-");
  });

  test("the customer asks for changes and staff start a new version; the old link says a newer version exists", async ({
    page,
    browser,
  }) => {
    const { quoteId, link } = await sentQuote(`수정고객${Date.now()}`);
    const customer = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const customerPage = await customer.newPage();
    await customerPage.goto(link);
    await customerPage.getByRole("button", { name: "수정 요청" }).click();
    await customerPage.getByLabel("바꾸고 싶은 내용").fill("타일 색을 밝은 회색으로 바꿔 주세요");
    await customerPage.getByRole("button", { name: "수정 요청 보내기" }).click();
    await expect(customerPage.getByText("수정을 요청하셨습니다.", { exact: false })).toBeVisible();

    await page.goto(`/quotes/${quoteId}`);
    await expect(page.getByText("타일 색을 밝은 회색으로 바꿔 주세요")).toBeVisible();
    await page.getByRole("button", { name: "새 버전 만들기" }).click();
    await expect(page.getByRole("link", { name: "2판" })).toBeVisible();

    await customerPage.reload();
    await expect(customerPage.getByText("새 버전의 견적서가 있습니다.", { exact: false })).toBeVisible();
    await expect(customerPage.getByRole("button", { name: "승인", exact: true })).toHaveCount(0);
    await customer.close();
  });

  test("the customer declines with a reason and staff see the label in history", async ({ page, browser }) => {
    const { quoteId, link } = await sentQuote(`거절고객${Date.now()}`);
    const customer = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const customerPage = await customer.newPage();
    await customerPage.goto(link);
    await customerPage.getByRole("button", { name: "거절" }).click();
    await customerPage.getByLabel("가격").check();
    await customerPage.getByRole("button", { name: "거절하기" }).click();
    await expect(customerPage.getByText("거절하신 견적서입니다.")).toBeVisible();
    await customer.close();

    await page.goto(`/quotes/${quoteId}`);
    await expect(page.getByText("고객검토 → 거절")).toBeVisible();
    await expect(page.locator("q", { hasText: /^가격$/ })).toBeVisible();
  });

  test("a withdrawn link shows the not-found page", async ({ page }) => {
    const { quoteId, link } = await sentQuote(`회수고객${Date.now()}`);
    await call("POST", `/quotes/${quoteId}/versions/1/withdraw`, undefined, users().managerToken);
    await page.goto(link);
    await expect(page.getByRole("heading", { name: "링크를 찾을 수 없습니다" })).toBeVisible();
  });

  test("customer page sends no-referrer and noindex headers", async ({ page }) => {
    const { link } = await sentQuote(`헤더고객${Date.now()}`);
    const res = await page.goto(link);
    expect(res!.headers()["referrer-policy"]).toBe("no-referrer");
    expect(res!.headers()["x-robots-tag"]).toContain("noindex");
  });
});

test.describe("the customer page on a phone", () => {
  test.use({ viewport: { width: 375, height: 740 }, storageState: { cookies: [], origins: [] } });

  test("the customer page works at 375 px: no horizontal page scroll", async ({ page }) => {
    const { link } = await sentQuote(`모바일고객${Date.now()}`);
    await page.goto(link);
    await expect(page.getByRole("button", { name: "승인", exact: true })).toBeVisible();
    await expect(page.getByText("440,000원").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
});

test.describe("as the estimator", () => {
  test.use({ storageState: estimator });

  test("an estimator sees the status but no send buttons", async ({ page }) => {
    const quoteId = await readyToSend(`견적담당${Date.now()}`);
    await page.goto(`/quotes/${quoteId}`);
    await expect(station(page)).toHaveText("발송대기");
    await expect(page.getByRole("button", { name: "고객에게 발송" })).toHaveCount(0);
  });
});
