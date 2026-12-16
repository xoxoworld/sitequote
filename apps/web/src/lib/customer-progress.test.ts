import type { PublicProgressView } from "@sitequote/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CustomerProgress } from "@/components/CustomerProgress";
import { completionNote } from "./customer-progress";

const progress = (
  over: Partial<PublicProgressView> = {},
): PublicProgressView => ({
  overall: 45,
  completedAt: null,
  closesAt: null,
  steps: [
    {
      id: "s1",
      name: "철거",
      startDate: "2027-01-04",
      endDate: "2027-01-05",
      status: "done",
      percent: 100,
      photos: [{ id: "p1" }, { id: "p2" }],
    },
    {
      id: "s2",
      name: "타일",
      startDate: null,
      endDate: null,
      status: "pending",
      percent: 0,
      photos: [],
    },
  ],
  ...over,
});

describe("completionNote", () => {
  it("is null while not complete", () => {
    expect(completionNote(progress())).toBeNull();
  });

  it("names the Seoul date the view closes on", () => {
    expect(
      completionNote(
        progress({
          completedAt: "2027-01-10T15:30:00Z",
          closesAt: "2027-04-10T15:30:00Z",
        }),
      ),
    ).toBe("공사가 완료되었습니다. 이 화면은 2027-04-11까지 볼 수 있습니다.");
  });
});

describe("CustomerProgress", () => {
  const html = renderToStaticMarkup(
    createElement(CustomerProgress, { token: "tok", progress: progress() }),
  );

  it("shows the overall percent, each step's status and dates", () => {
    expect(html).toContain("공사 진행");
    expect(html).toContain("45%");
    expect(html).toContain("완료");
    expect(html).toContain("2027-01-04 ~ 2027-01-05");
    expect(html).toContain("대기");
  });

  it("links each thumbnail to the view size on this link", () => {
    expect(html).toContain('href="/q/tok/photos/p1/view"');
    expect(html).toContain('src="/q/tok/photos/p1/thumb"');
    expect(html).toContain('alt="철거 사진 2"');
  });

  it("a step with no photos renders no photo list", () => {
    const only = renderToStaticMarkup(
      createElement(CustomerProgress, {
        token: "tok",
        progress: progress({ steps: [progress().steps[1]!] }),
      }),
    );
    expect(only).not.toContain("<ul");
    expect(only).not.toContain("<img");
  });
});
