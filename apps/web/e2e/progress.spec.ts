import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { acceptedQuote, call, stateFile, users } from "./api";

const manager = stateFile("manager");
const estimator = stateFile("estimator");
const FIXTURES = join(__dirname, "..", "..", "api", "test", "fixtures");
const PNG = readFileSync(join(FIXTURES, "photo.png"));
const LARGE = readFileSync(join(FIXTURES, "photo-large-exif.jpg"));
const PDF = readFileSync(join(FIXTURES, "not-an-image.pdf"));

const step = (page: Page, name: string) =>
  page.locator(`[data-step="${name}"]`);

/** The customer has no account: a fresh browser without cookies. */
async function customerPage(browser: Browser, link: string) {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto(link);
  return { page, close: () => context.close() };
}

async function upload(
  page: Page,
  stepName: string,
  file: { name: string; mimeType: string; buffer: Buffer },
) {
  const input = step(page, stepName).getByLabel("사진 올리기");
  await expect(input).toBeEnabled(); // hydrated, so the change is not lost
  await input.setInputFiles(file);
}

test.describe("construction progress", () => {
  test.use({ storageState: manager });

  test("manager records a step, uploads a photo, and the customer sees progress and the photo but not the memo", async ({
    page,
    browser,
  }) => {
    const { quoteId, link } = await acceptedQuote(`공정고객${Date.now()}`);
    await page.goto(`/quotes/${quoteId}`);
    await expect(
      page.getByRole("heading", { name: "공정", level: 2 }),
    ).toBeVisible();
    await expect(
      page.getByRole("progressbar", { name: "전체 진행률" }),
    ).toHaveAttribute("aria-valuenow", "0");

    const demolition = step(page, "철거");
    await demolition.getByRole("button", { name: "기록" }).click();
    await demolition.getByLabel("시작일").fill("2027-01-04");
    await demolition.getByLabel("종료일").fill("2027-01-06");
    await demolition.getByLabel("상태").selectOption("in_progress");
    await demolition.getByLabel("진행률(%)").fill("40");
    await demolition
      .getByLabel("메모 (직원만 봅니다)")
      .fill("관리실 열쇠 수령 필요");
    await demolition.getByRole("button", { name: "저장" }).click();
    await expect(
      demolition.getByText("메모: 관리실 열쇠 수령 필요"),
    ).toBeVisible();
    await expect(demolition.getByText("2027-01-04 ~ 2027-01-06")).toBeVisible();
    await expect(
      page.getByRole("progressbar", { name: "전체 진행률" }),
    ).toHaveAttribute("aria-valuenow", "20");

    await expect(
      demolition.getByText("고객 진행 화면에 보입니다"),
    ).toBeVisible();
    await upload(page, "철거", {
      name: "site.png",
      mimeType: "image/png",
      buffer: PNG,
    });
    // The queue makes the thumbnail; the section reloads itself while a photo is processing.
    const thumb = demolition.getByRole("img", { name: "철거 사진 1" });
    await expect(thumb).toBeVisible({ timeout: 30_000 });
    expect(
      await thumb.evaluate((img: HTMLImageElement) => img.naturalWidth),
    ).toBeGreaterThan(0);

    const customer = await customerPage(browser, link);
    await expect(
      customer.page.getByRole("heading", { name: "공사 진행" }),
    ).toBeVisible();
    const seen = step(customer.page, "철거");
    await expect(seen.getByText("진행 중")).toBeVisible();
    await expect(seen.getByText("40%")).toBeVisible();
    await expect(seen.getByText("2027-01-04 ~ 2027-01-06")).toBeVisible();
    const photo = seen.getByRole("img", { name: "철거 사진 1" });
    await expect(photo).toBeVisible();
    expect(
      await photo.evaluate((img: HTMLImageElement) => img.naturalWidth),
    ).toBeGreaterThan(0);
    await expect(customer.page.getByText("관리실 열쇠 수령 필요")).toHaveCount(
      0,
    );
    await customer.close();
  });

  test("manager adds, moves and deletes a step", async ({ page }) => {
    const { quoteId } = await acceptedQuote(`공정편집${Date.now()}`);
    await page.goto(`/quotes/${quoteId}`);
    await page.getByLabel("새 공정").fill("마감 청소");
    await page.getByRole("button", { name: "공정 추가" }).click();
    const names = page.locator("[data-step]");
    await expect(names).toHaveCount(3);
    await expect(names.last()).toHaveAttribute("data-step", "마감 청소");

    await page.getByRole("button", { name: "마감 청소 위로" }).click();
    await expect(names.nth(1)).toHaveAttribute("data-step", "마감 청소");

    await page.getByRole("button", { name: "마감 청소 삭제" }).click();
    await step(page, "마감 청소")
      .getByRole("button", { name: "삭제하기" })
      .click();
    await expect(names).toHaveCount(2);
    await expect(step(page, "마감 청소")).toHaveCount(0);
  });

  test("refused uploads say why: not an image, and too large to send", async ({
    page,
  }) => {
    const { quoteId } = await acceptedQuote(`공정거절${Date.now()}`);
    await page.goto(`/quotes/${quoteId}`);
    const alert = step(page, "방수").getByRole("alert");

    await upload(page, "방수", {
      name: "photo.jpg",
      mimeType: "image/jpeg",
      buffer: PDF,
    });
    await expect(alert).toContainText(
      "JPEG, PNG, WebP 사진만 올릴 수 있습니다.",
    );

    // Nothing the browser can shrink, and over the limit: it is never sent.
    let sent = 0;
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/files/progress/")) sent++;
    });
    await upload(page, "방수", {
      name: "huge.png",
      mimeType: "image/png",
      buffer: Buffer.alloc(5 * 1024 * 1024),
    });
    await expect(alert).toContainText("huge.png: 사진이 너무 큽니다.");
    expect(sent).toBe(0);
    await expect(
      step(page, "방수").getByRole("list", { name: "방수 사진" }),
    ).toHaveCount(0);
  });

  test("a large phone photo arrives upright, at most 2560 px and without EXIF", async ({
    page,
  }) => {
    const { quoteId } = await acceptedQuote(`공정큰사진${Date.now()}`);
    await page.goto(`/quotes/${quoteId}`);
    expect(LARGE.includes("Exif")).toBe(true);
    await upload(page, "철거", {
      name: "phone.jpg",
      mimeType: "image/jpeg",
      buffer: LARGE,
    });
    const thumb = step(page, "철거").getByRole("img", { name: "철거 사진 1" });
    await expect(thumb).toBeVisible({ timeout: 30_000 });
    const original = (await thumb.getAttribute("src"))!.replace(
      /thumb$/,
      "original",
    );
    const photo = await page.evaluate(async (url) => {
      const blob = await (await fetch(url)).blob();
      const bitmap = await createImageBitmap(blob);
      const bytes = new TextDecoder("latin1").decode(await blob.arrayBuffer());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      // The fixture's left edge is red as stored, so its top is red once turned upright.
      const [r, g] = ctx.getImageData(bitmap.width / 2, 20, 1, 1).data;
      return {
        width: bitmap.width,
        height: bitmap.height,
        exif: bytes.includes("Exif"),
        redOnTop: r! > 150 && g! < 100,
      };
    }, original);
    expect(photo).toEqual({
      width: 1920,
      height: 2560,
      exif: false,
      redOnTop: true,
    });
  });

  test("the quote list shows the contracted quote's progress", async ({
    page,
  }) => {
    const name = `공정목록${Date.now()}`;
    const { quoteId } = await acceptedQuote(name);
    const { steps } = await call<{ steps: { id: string }[] }>(
      "GET",
      `/quotes/${quoteId}/progress`,
      undefined,
      users().managerToken,
    );
    await call(
      "PATCH",
      `/progress/steps/${steps[0]!.id}`,
      { status: "done" },
      users().managerToken,
    );
    await page.goto("/quotes");
    const row = page.getByRole("row").filter({ hasText: name });
    await expect(row).toContainText("계약확정");
    await expect(row).toContainText("진행 50%");
  });

  test("all steps done: the customer sees the completion note", async ({
    browser,
  }) => {
    const { quoteId, link } = await acceptedQuote(`공정완료${Date.now()}`);
    const { managerToken } = users();
    const { steps } = await call<{ steps: { id: string }[] }>(
      "GET",
      `/quotes/${quoteId}/progress`,
      undefined,
      managerToken,
    );
    for (const s of steps)
      await call(
        "PATCH",
        `/progress/steps/${s.id}`,
        { status: "done" },
        managerToken,
      );

    const customer = await customerPage(browser, link);
    await expect(
      customer.page
        .getByRole("status")
        .filter({ hasText: "공사가 완료되었습니다." }),
    ).toContainText(/이 화면은 \d{4}-\d{2}-\d{2}까지 볼 수 있습니다\./);
    await expect(
      customer.page.getByRole("progressbar", { name: "전체 진행률" }),
    ).toHaveAttribute("aria-valuenow", "100");
    await customer.close();
  });
});

test.describe("an estimator on a contracted quote", () => {
  test.use({ storageState: estimator });

  test("records status and uploads, but sees no add, delete, move or rename controls", async ({
    page,
  }) => {
    const { quoteId } = await acceptedQuote(`공정견적${Date.now()}`);
    await page.goto(`/quotes/${quoteId}`);
    const waterproofing = step(page, "방수");
    await expect(waterproofing).toBeVisible();
    await expect(page.getByRole("button", { name: "공정 추가" })).toHaveCount(
      0,
    );
    await expect(page.getByRole("button", { name: /위로|아래로/ })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole("button", { name: /^방수 삭제$|^철거 삭제$/ }),
    ).toHaveCount(0);
    await expect(waterproofing.getByLabel("사진 올리기")).toBeAttached();

    await waterproofing.getByRole("button", { name: "기록" }).click();
    await expect(waterproofing.getByLabel("공정 이름")).toHaveCount(0);
    await waterproofing.getByLabel("상태").selectOption("done");
    await waterproofing.getByRole("button", { name: "저장" }).click();
    await expect(waterproofing.locator('[data-status="done"]')).toHaveText(
      "완료",
    );
  });
});

test.describe("a stale page", () => {
  test.use({ storageState: estimator });

  test("saving a step a manager just deleted says so in Korean and drops the step", async ({
    page,
  }) => {
    const { quoteId } = await acceptedQuote(`공정삭제됨${Date.now()}`);
    await page.goto(`/quotes/${quoteId}`);
    const waterproofing = step(page, "방수");
    await waterproofing.getByRole("button", { name: "기록" }).click();
    await waterproofing.getByLabel("상태").selectOption("done");

    const { managerToken } = users();
    const { steps } = await call<{ steps: { id: string; name: string }[] }>(
      "GET",
      `/quotes/${quoteId}/progress`,
      undefined,
      managerToken,
    );
    await call(
      "DELETE",
      `/progress/steps/${steps.find((s) => s.name === "방수")!.id}`,
      undefined,
      managerToken,
    );

    await waterproofing.getByRole("button", { name: "저장" }).click();
    await expect(
      page.getByText("다른 사람이 이미 지웠습니다. 화면을 새로 고쳤습니다."),
    ).toBeVisible();
    await expect(page.locator("[data-step]")).toHaveCount(1);
    await expect(page.getByText("다른 사람이 이미 지웠습니다. 화면을 새로 고쳤습니다.")).toBeVisible();
  });
});
