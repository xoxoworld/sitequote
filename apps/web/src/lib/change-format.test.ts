import { describe, expect, it } from "vitest";
import {
  changePreview,
  changeStatusLabel,
  emptyChangeRow,
  parseSignedWon,
  signedWon,
  toChangeBody,
} from "./change-format";

const contract = { supply: 740_000, vat: 74_000, total: 814_000 };
const row = (name: string, amount: string, description = "") => ({ name, amount, description });

describe("signedWon", () => {
  it("always says the direction", () => {
    expect(signedWon(3_300_000)).toBe("+3,300,000원");
    expect(signedWon(-500_000)).toBe("−500,000원");
    expect(signedWon(0)).toBe("0원");
  });
});

describe("parseSignedWon", () => {
  it("reads what people type", () => {
    expect(parseSignedWon("300,000")).toBe(300_000);
    expect(parseSignedWon(" +1 000 ")).toBe(1_000);
    expect(parseSignedWon("-500,000원")).toBe(-500_000);
    expect(parseSignedWon("−500,000")).toBe(-500_000);
  });
  it("refuses 0, fractions, words and anything past 1조", () => {
    for (const bad of ["", "0", "-0", "1.5", "만원", "1000000000001", "--5"]) expect(parseSignedWon(bad)).toBeNull();
    expect(parseSignedWon("1000000000000")).toBe(1_000_000_000_000);
  });
});

describe("changeStatusLabel", () => {
  it("names all seven", () => {
    expect(
      (["draft", "in_review", "ready_to_send", "sent", "accepted", "declined", "withdrawn"] as const).map(changeStatusLabel),
    ).toEqual(["작성중", "내부검토", "발송대기", "고객검토", "승인됨", "거절됨", "회수됨"]);
  });
});

describe("toChangeBody", () => {
  it("drops blank rows and trims", () => {
    expect(toChangeBody(" 욕실 변경 ", [row(" 타일 ", "300,000", " 고급형 "), row("전기", "-1"), emptyChangeRow()])).toEqual({
      body: {
        title: "욕실 변경",
        lines: [
          { name: "타일", amount: 300_000, description: "고급형" },
          { name: "전기", amount: -1 },
        ],
      },
    });
  });
  it("says what to fix", () => {
    const error = (title: string, rows: ReturnType<typeof row>[]) => {
      const out = toChangeBody(title, rows);
      return "error" in out ? out.error : null;
    };
    expect(error(" ", [row("타일", "1")])).toBe("제목을 입력해 주세요.");
    expect(error("a", [emptyChangeRow()])).toBe("바뀌는 공종을 하나 이상 적어 주세요.");
    expect(error("a", [row("", "1")])).toBe("1행: 공종을 입력해 주세요.");
    expect(error("a", [row("타일", "0")])).toBe("1행: 금액은 0이 아닌 정수로 입력해 주세요. 줄어들면 −를 붙입니다.");
    expect(error("a", [row("타일", "1"), row("타일 ", "2")])).toBe("같은 공종은 한 줄에만 적어 주세요.");
    expect(error("a", Array.from({ length: 51 }, (_, i) => row(`공종${i}`, "1")))).toBe("한 변경에는 50줄까지 적을 수 있습니다.");
  });
});

describe("changePreview", () => {
  it("is the server's own formula on the current contract", () => {
    expect(changePreview(contract, [row("방수", "300,000"), emptyChangeRow()])).toEqual({
      supplyDelta: 300_000,
      vatDelta: 30_000,
      totalDelta: 330_000,
      supplyAfter: 1_040_000,
      vatAfter: 104_000,
      totalAfter: 1_144_000,
    });
  });
  it("is null while an amount is not a number yet", () => {
    expect(changePreview(contract, [row("방수", "-")])).toBeNull();
    expect(changePreview(contract, [emptyChangeRow()])).toBeNull();
  });
});
