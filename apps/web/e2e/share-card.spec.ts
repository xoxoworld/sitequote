import { expect, test } from "@playwright/test";

test("a shared link shows a title, a description and an image without signing in", async ({ page, request }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
  const meta = (name: string) => page.locator(`meta[property="${name}"], meta[name="${name}"]`);
  await expect(meta("og:title")).toHaveAttribute("content", "sitequote");
  await expect(meta("og:description")).toHaveAttribute("content", "건설 견적 · 공정 관리");
  await expect(meta("twitter:card")).toHaveAttribute("content", "summary_large_image");
  const image = await request.get((await meta("og:image").getAttribute("content"))!);
  expect(image.headers()["content-type"]).toBe("image/png");
  const png = await image.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
});
