import { expect, test, type Page } from "@playwright/test";
import { call, inboundInquiry, stateFile, users } from "./api";

const bell = (page: Page) => page.getByRole("button", { name: /^알림/ });
/** The newest notification in the open panel (older ones from other specs stay listed). */
const newest = (page: Page) =>
  page
    .getByRole("dialog", { name: "알림" })
    .getByRole("listitem")
    .first()
    .getByRole("button");

test.use({ storageState: stateFile("estimator") });

test("a homepage inquiry shows up live, opens with its badge, and becomes a quote", async ({
  page,
}) => {
  const name = `연동${Date.now()}`;
  await call("POST", "/notifications/read-all", undefined, users().estimatorToken);
  await page.goto("/requests");
  await expect(page.locator("[data-connected]")).toBeVisible();

  const requestId = await inboundInquiry(name);

  await expect(bell(page)).toHaveAccessibleName("알림, 안 읽음 1개");
  // The open request list refreshes by itself.
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toContainText("홈페이지 문의");

  await bell(page).click();
  await expect(newest(page)).toHaveText(
    new RegExp(`^홈페이지에서 새 견적 요청이 들어왔습니다 · ${name}`),
  );
  await newest(page).click();
  await page.waitForURL(new RegExp(`/requests/${requestId}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(name);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("홈페이지 문의");
  await expect(page.getByRole("definition").filter({ hasText: "010-1234-5678" })).toBeVisible();

  await page.getByRole("button", { name: "견적서 만들기" }).click();
  await page.waitForURL(/\/quotes\/[0-9a-f-]{36}/);
});

test("sending the same inquiry twice makes one request", async () => {
  const key = crypto.randomUUID();
  const first = await inboundInquiry(`중복${Date.now()}`, key);
  const res = await fetch("http://localhost:4000/v1/integrations/inquiries", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${users().integrationKey}`,
      "idempotency-key": key,
    },
    body: JSON.stringify({
      name: "다른이름",
      phone: "010-1234-5678",
      description: "같은 문의를 다시 보냅니다. 하나만 생겨야 합니다.",
    }),
  });
  expect(res.status).toBe(200);
  expect(((await res.json()) as { id: string }).id).toBe(first);
});
