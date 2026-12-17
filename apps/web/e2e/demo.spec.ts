import { DEMO_EMAILS, DEMO_PASSWORD, ROLE_LABELS, type Role } from "@sitequote/shared";
import { expect, test } from "@playwright/test";
import { call } from "./api";

const BUTTONS: Record<Role, string> = {
  owner: "대표로 시작",
  manager: "팀장으로 시작",
  estimator: "견적담당으로 시작",
};

test.describe("the demo entry on the sign-in page", () => {
  for (const role of ["owner", "manager", "estimator"] as const)
    test(`${BUTTONS[role]}: one click signs in as ${role}`, async ({ page }) => {
      await page.goto("/login");
      await expect(
        page.getByRole("heading", {
          name: "데모로 둘러보기(매일 새벽 4시 초기화)",
        }),
      ).toBeVisible();
      await page.getByRole("button", { name: BUTTONS[role] }).click();
      await expect(page).toHaveURL(/\/quotes$/);
      await expect(page.getByRole("banner")).toContainText(ROLE_LABELS[role]);
      await expect(page.getByRole("banner")).toContainText("자연건축");
    });

  test("signing in returns to the page the visitor asked for", async ({
    page,
  }) => {
    await page.goto("/requests/new");
    await page.getByRole("button", { name: BUTTONS.owner }).click();
    await expect(page).toHaveURL(/\/requests\/new$/);
  });

  test("the example under construction shows the progress and four photos", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: "공사 진행 중인 견적" }).click();
    await expect(page).toHaveURL(/\/q\/[A-Za-z0-9_-]{43}$/);
    await expect(
      page.getByRole("heading", { name: "공사 진행" }),
    ).toBeVisible();
    await expect(page.getByRole("img", { name: /사진 \d$/ })).toHaveCount(4);
  });

  test("an example that does not exist is a 404", async ({ request }) => {
    const res = await request.get("/demo/customer/everything");
    expect(res.status()).toBe(404);
  });

  test("the example waiting for a decision can be decided; once a visitor withdraws it, the link says it is gone", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: "승인 대기 중인 견적" }).click();
    await expect(page.getByRole("button", { name: "승인", exact: true })).toBeVisible();
    const number = await page.getByText(/^Q-\d{4}-\d{4}$/).textContent();

    const { accessToken } = await call<{ accessToken: string }>(
      "POST",
      "/auth/token",
      { email: DEMO_EMAILS.manager, password: DEMO_PASSWORD },
    );
    const { items } = await call<{ items: { id: string; number: string }[] }>(
      "GET",
      "/quotes",
      undefined,
      accessToken,
    );
    const version = `/quotes/${items.find((q) => q.number === number)!.id}/versions/1`;
    await call("POST", `${version}/withdraw`, undefined, accessToken);
    try {
      await page.goto("/demo/customer/pending");
      await expect(
        page.getByRole("heading", { name: "링크를 찾을 수 없습니다" }),
      ).toBeVisible();
    } finally {
      // The demo data is shared and reset once a day: leave it as it was for the next local run.
      await call("POST", `${version}/resend`, {}, accessToken);
    }
  });
});
