import { expect, test } from "@playwright/test";
import { acceptedQuote, call, stateFile } from "./api";

const FAKE_TOSS = "http://127.0.0.1:4010";

type Order = { orderId: string; amount: number };

test.describe("the deposit payment", () => {
  test.use({ storageState: stateFile("manager") });

  test("the customer pays, staff see it and refund part of it, and the author is told", async ({ page, browser }) => {
    const name = `계약금고객${Date.now()}`;
    const { quoteId, link, token } = await acceptedQuote(name);

    const customer = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const customerPage = await customer.newPage();
    await customerPage.goto(link);
    await expect(customerPage.getByRole("button", { name: "계약금 결제하기" })).toBeVisible();
    await expect(customerPage.getByText("테스트 결제입니다. 실제로 돈이 나가지 않습니다.")).toBeVisible();

    // Instead of the Toss window: open the order as the page would, approve it at the fake, come back.
    const order = await call<Order>("POST", `/public/links/${token}/payment`);
    const approved = await fetch(`${FAKE_TOSS}/__approve`, {
      method: "POST",
      body: JSON.stringify({ orderId: order.orderId, amount: order.amount }),
    });
    const { paymentKey } = (await approved.json()) as { paymentKey: string };
    const success = new URLSearchParams({ paymentKey, orderId: order.orderId, amount: String(order.amount) });
    await customerPage.goto(`${link}/payment/success?${success}`);
    await expect(customerPage.getByRole("region", { name: "계약금" }).getByText("결제 완료", { exact: true })).toBeVisible();
    // Opening the success page again (refresh, second tab) shows the same result.
    await customerPage.reload();
    await expect(customerPage.getByRole("region", { name: "계약금" }).getByText("결제 완료", { exact: true })).toBeVisible();

    await page.goto(`/quotes/${quoteId}`);
    const panel = page.getByRole("region", { name: "계약금" });
    await expect(panel.getByText("결제 완료", { exact: true })).toBeVisible();

    const part = 1000;
    await panel.getByRole("button", { name: "환불하기" }).click();
    await panel.getByLabel("환불 금액(원)").fill(String(part));
    await panel.getByLabel("환불 사유").fill("고객 요청으로 일부 환불");
    await panel.getByRole("button", { name: "다음" }).click();
    await panel.getByRole("button", { name: "환불 확인" }).click();
    await expect(panel.getByText("일부 환불", { exact: true })).toBeVisible();
    await expect(panel.getByRole("cell", { name: "고객 요청으로 일부 환불" })).toBeVisible();
    await expect(panel.getByRole("cell", { name: "완료" })).toBeVisible();

    await customerPage.goto(link);
    await expect(customerPage.getByRole("region", { name: "계약금" }).getByText("일부 환불", { exact: true })).toBeVisible();
    await customer.close();

    // The quote's author (the estimator) is told about the payment.
    const author = await browser.newContext({ storageState: stateFile("estimator") });
    const authorPage = await author.newPage();
    await authorPage.goto("/quotes");
    await authorPage.getByRole("button", { name: /^알림/ }).click();
    await expect(
      authorPage.getByRole("dialog", { name: "알림" }).getByText(`계약금이 결제되었습니다 · ${name}`),
    ).toBeVisible();
    await author.close();
  });

  test("an estimator sees the deposit but has no refund button", async ({ browser }) => {
    const { quoteId, token } = await acceptedQuote(`계약금견적담당${Date.now()}`);
    const order = await call<Order>("POST", `/public/links/${token}/payment`);
    const { paymentKey } = (await (
      await fetch(`${FAKE_TOSS}/__approve`, {
        method: "POST",
        body: JSON.stringify({ orderId: order.orderId, amount: order.amount }),
      })
    ).json()) as { paymentKey: string };
    await call("POST", `/public/links/${token}/payment/confirm`, { paymentKey, orderId: order.orderId, amount: order.amount });

    const context = await browser.newContext({ storageState: stateFile("estimator") });
    const page = await context.newPage();
    await page.goto(`/quotes/${quoteId}`);
    const panel = page.getByRole("region", { name: "계약금" });
    await expect(panel.getByText("결제 완료", { exact: true })).toBeVisible();
    await expect(panel.getByRole("button", { name: "환불하기" })).toHaveCount(0);
    await context.close();
  });
});
