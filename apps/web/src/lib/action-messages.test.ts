import { describe, expect, it } from "vitest";
import {
  customerMessageFor,
  demoMessage,
  messageFor,
  progressMessageFor,
} from "./action-messages";

describe("messageFor", () => {
  it("says the two refund refusals", () => {
    expect(
      messageFor({ ok: false, status: 422, message: "x", code: "REFUND_TOO_LARGE" }),
    ).toBe("남은 금액보다 많이 환불할 수 없습니다.");
    expect(
      messageFor({ ok: false, status: 409, message: "x", code: "REFUND_IN_PROGRESS" }),
    ).toBe("다른 환불을 처리하고 있습니다.");
  });

  it("says a refund key reused with another body", () => {
    expect(
      messageFor({ ok: false, status: 422, message: "x", code: "IDEMPOTENCY_KEY_MISMATCH" }),
    ).toBe("요청 내용이 바뀌었습니다. 다시 시도해 주세요.");
  });

  it("success has no message", () => {
    expect(messageFor({ ok: true, data: undefined })).toBeNull();
  });

  it("409 Already handled", () => {
    expect(
      messageFor({ ok: false, status: 409, message: "Already handled" }),
    ).toBe("다른 사람이 먼저 처리했습니다. 화면을 새로 고쳤습니다.");
  });

  it("409 Version is not editable", () => {
    expect(
      messageFor({
        ok: false,
        status: 409,
        message: "Version is not editable",
      }),
    ).toBe("이 버전은 더 이상 고칠 수 없습니다.");
  });

  it("403", () => {
    expect(
      messageFor({
        ok: false,
        status: 403,
        message: "Only the author can edit this version",
      }),
    ).toBe("이 작업을 할 권한이 없습니다.");
  });

  it.each([
    [
      "Add at least one item before submitting",
      "항목을 하나 이상 저장한 뒤 승인 요청하세요.",
    ],
    [
      "A new version can't be started now",
      "지금은 새 버전을 만들 수 없습니다.",
    ],
    [
      "validUntil must be a date from 2026-12-13",
      "유효기한은 오늘 이후 날짜여야 합니다.",
    ],
    [
      "The total may not exceed 1000000000000 won",
      "합계는 1조 원을 넘을 수 없습니다.",
    ],
  ])("%s → Korean", (message, korean) => {
    expect(messageFor({ ok: false, status: 409, message })).toBe(korean);
  });

  it("anything else passes the API message through", () => {
    expect(
      messageFor({ ok: false, status: 400, message: "something new" }),
    ).toBe("something new");
  });
});

describe("customerMessageFor", () => {
  it("success has no message", () => {
    expect(customerMessageFor({ ok: true, data: undefined })).toBeNull();
  });

  it("customer 409 says the quote was already handled", () => {
    expect(
      customerMessageFor({
        ok: false,
        status: 409,
        message: "Already handled",
      }),
    ).toBe("이미 처리된 견적서입니다. 화면을 새로 고쳤습니다.");
  });

  it("429 asks to retry later", () => {
    expect(
      customerMessageFor({
        ok: false,
        status: 429,
        message: "ThrottlerException: Too Many Requests",
      }),
    ).toBe("요청이 많습니다. 잠시 후 다시 시도해 주세요.");
  });

  it("anything else stays in Korean", () => {
    expect(
      customerMessageFor({
        ok: false,
        status: 400,
        message: "reason must be shorter",
      }),
    ).toBe("처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  });
});

describe("messageFor (sending)", () => {
  it("validity passed asks for a new version", () => {
    expect(
      messageFor({
        ok: false,
        status: 409,
        message: "Validity has passed; start a new version",
      }),
    ).toBe("유효기간이 지났습니다. 새 버전을 만들어 보내세요.");
  });

  it("a bad email is said in Korean", () => {
    expect(
      messageFor({
        ok: false,
        status: 400,
        message: "customerEmail must be an email",
      }),
    ).toBe("이메일 주소를 확인해 주세요.");
  });
});

describe("progress messages", () => {
  it.each([
    [
      "The steps changed; reload and try again",
      "다른 사람이 공정을 바꿨습니다. 화면을 새로 고쳤습니다.",
    ],
    ["startDate must not be after endDate", "시작일이 종료일보다 늦습니다."],
    [
      "percent can be set only while the step is in progress",
      "진행률은 진행 중일 때만 입력할 수 있습니다.",
    ],
  ])("%s", (message, text) => {
    expect(messageFor({ ok: false, status: 409, message })).toBe(text);
  });
});

describe("progressMessageFor", () => {
  it("a step or photo someone else deleted (404) says so in Korean", () => {
    expect(
      progressMessageFor({ ok: false, status: 404, message: "Not Found" }),
    ).toBe("다른 사람이 이미 지웠습니다. 화면을 새로 고쳤습니다.");
  });

  it("everything else reads as messageFor", () => {
    expect(
      progressMessageFor({
        ok: false,
        status: 409,
        message: "The steps changed; reload and try again",
      }),
    ).toBe("다른 사람이 공정을 바꿨습니다. 화면을 새로 고쳤습니다.");
    expect(progressMessageFor({ ok: true, data: undefined })).toBeNull();
  });
});

describe("demo refusals", () => {
  const refused = (message: string) =>
    ({ ok: false, status: 403, message }) as const;

  it("say what a demo account cannot do, and that today's limit is reached", () => {
    expect(messageFor(refused("Demo accounts cannot do this"))).toBe(
      "데모 계정에서는 할 수 없습니다.",
    );
    expect(messageFor(refused("Demo limit reached"))).toBe(
      "데모 한도에 도달했습니다. 내일 초기화됩니다.",
    );
    expect(demoMessage("Demo limit reached")).toBe(
      "데모 한도에 도달했습니다. 내일 초기화됩니다.",
    );
  });

  it("any other 403 keeps its text", () => {
    expect(messageFor(refused("Forbidden resource"))).toBe(
      "이 작업을 할 권한이 없습니다.",
    );
    expect(demoMessage("Forbidden resource")).toBeNull();
  });
});
