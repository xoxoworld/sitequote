import type { StepView } from "@sitequote/shared";
import { describe, expect, it } from "vitest";
import {
  dateRange,
  formFor,
  moveStep,
  processingKey,
  STATUS_LABEL,
  stepPatch,
} from "./progress-form";

const step = (over: Partial<StepView> = {}): StepView => ({
  id: "s1",
  name: "타일",
  startDate: null,
  endDate: null,
  status: "pending",
  percent: 0,
  contractAmount: 0,
  memo: null,
  amountChanged: false,
  photos: [],
  updatedAt: "2027-01-01T00:00:00Z",
  ...over,
});

describe("stepPatch", () => {
  it("saving an unchanged percent still counts while the amount moved (stage 11)", () => {
    const s = step({ status: "in_progress", percent: 40, amountChanged: true });
    expect(stepPatch(s, formFor(s))).toEqual({ patch: { percent: 40 } });
  });

  it("no change → null", () => {
    const s = step({ startDate: "2027-01-04", memo: "메모" });
    expect(stepPatch(s, formFor(s))).toBeNull();
  });

  it("status done sends status only (no percent)", () => {
    const s = step({ status: "in_progress", percent: 40 });
    expect(stepPatch(s, { ...formFor(s), status: "done" })).toEqual({
      patch: { status: "done" },
    });
  });

  it("done → in_progress always sends percent from the form", () => {
    const s = step({ status: "done", percent: 100 });
    expect(
      stepPatch(s, { ...formFor(s), status: "in_progress", percent: "70" }),
    ).toEqual({
      patch: { status: "in_progress", percent: 70 },
    });
    expect(stepPatch(s, { ...formFor(s), status: "in_progress" })).toEqual({
      patch: { status: "in_progress", percent: 100 },
    });
  });

  it("a percent change alone is sent while in progress", () => {
    const s = step({ status: "in_progress", percent: 40 });
    expect(stepPatch(s, { ...formFor(s), percent: "55" })).toEqual({
      patch: { percent: 55 },
    });
  });

  it("empty dates and memo become null", () => {
    const s = step({
      startDate: "2027-01-04",
      endDate: "2027-01-10",
      memo: "메모",
    });
    expect(
      stepPatch(s, { ...formFor(s), startDate: "", endDate: "", memo: "  " }),
    ).toEqual({
      patch: { startDate: null, endDate: null, memo: null },
    });
  });

  it("start after end → error", () => {
    const s = step();
    expect(
      stepPatch(s, {
        ...formFor(s),
        startDate: "2027-01-10",
        endDate: "2027-01-04",
      }),
    ).toEqual({
      error: "시작일이 종료일보다 늦습니다.",
    });
  });

  it("percent outside 0–100 or not an integer → error", () => {
    const s = step({ status: "in_progress", percent: 10 });
    for (const percent of ["101", "-1", "4.5", "abc", ""]) {
      expect(stepPatch(s, { ...formFor(s), percent })).toEqual({
        error: "진행률은 0~100 사이 정수입니다.",
      });
    }
  });

  it("an empty or too long name → error; a trimmed rename is sent", () => {
    const s = step();
    expect(stepPatch(s, { ...formFor(s), name: "  " })).toEqual({
      error: "공정 이름을 입력해 주세요.",
    });
    expect(stepPatch(s, { ...formFor(s), name: "가".repeat(101) })).toEqual({
      error: "공정 이름은 100자까지입니다.",
    });
    expect(stepPatch(s, { ...formFor(s), name: " 욕실 타일 " })).toEqual({
      patch: { name: "욕실 타일" },
    });
  });

  it("a memo over 2000 characters → error", () => {
    const s = step();
    expect(stepPatch(s, { ...formFor(s), memo: "가".repeat(2001) })).toEqual({
      error: "메모는 2,000자까지입니다.",
    });
  });
});

describe("moveStep", () => {
  it("moves up and down and keeps the ends", () => {
    expect(moveStep(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(moveStep(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
    expect(moveStep(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(moveStep(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
  });
});

it("labels every status in Korean", () => {
  expect(STATUS_LABEL).toEqual({
    pending: "대기",
    in_progress: "진행 중",
    done: "완료",
  });
});

it("dateRange covers both ends, one end and none", () => {
  expect(dateRange("2027-01-04", "2027-01-10")).toBe("2027-01-04 ~ 2027-01-10");
  expect(dateRange("2027-01-04", null)).toBe("2027-01-04 ~");
  expect(dateRange(null, "2027-01-10")).toBe("~ 2027-01-10");
  expect(dateRange(null, null)).toBeNull();
});

describe("processingKey", () => {
  const photo = (id: string, state: "processing" | "ready" | "failed") => ({
    id,
    state,
    createdAt: "2027-01-01T00:00:00Z",
  });

  it("is empty when nothing is processing", () => {
    expect(
      processingKey([
        step({ photos: [photo("a", "ready"), photo("b", "failed")] }),
      ]),
    ).toBe("");
  });

  it("changes when a new photo starts processing, so polling starts over", () => {
    const before = processingKey([
      step({ photos: [photo("a", "processing")] }),
    ]);
    const after = processingKey([
      step({ photos: [photo("a", "processing"), photo("b", "processing")] }),
    ]);
    expect(before).toBe("a");
    expect(after).not.toBe(before);
  });

  it("does not depend on step order", () => {
    const one = step({ id: "s1", photos: [photo("b", "processing")] });
    const two = step({ id: "s2", photos: [photo("a", "processing")] });
    expect(processingKey([one, two])).toBe(processingKey([two, one]));
  });
});
