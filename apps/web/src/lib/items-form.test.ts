import { describe, expect, it } from "vitest";
import { parseRow, rowFromItem, toPayload, type Row } from "./items-form";

const row = (over: Partial<Row> = {}): Row => ({
  name: "타일",
  spec: "",
  unit: "m²",
  quantity: "12.5",
  unitPrice: "45000",
  note: "",
  ...over,
});
const blank: Row = {
  name: "",
  spec: "",
  unit: "",
  quantity: "",
  unitPrice: "",
  note: "",
};

describe("items form", () => {
  it("45,000 is accepted as 45000", () => {
    expect(parseRow(row({ unitPrice: "45,000" })).item?.unitPrice).toBe(45000);
  });

  it("1,5 is a quantity error", () => {
    expect(parseRow(row({ quantity: "1,5" })).errors.quantity).toBe(
      "수량은 소수 셋째 자리까지 숫자로 입력하세요",
    );
  });

  it("12.5000 is a quantity error", () => {
    expect(
      parseRow(row({ quantity: "12.5000" })).errors.quantity,
    ).toBeDefined();
  });

  it("a blank last row is dropped", () => {
    expect(toPayload([row(), blank], "2027-01-31").body?.items).toHaveLength(1);
  });

  it("a missing name is reported on its row", () => {
    const res = toPayload([row(), row({ name: " " })], "2027-01-31");
    expect(res.body).toBeUndefined();
    expect(res.rowErrors).toEqual({ 1: { name: "공종명을 입력하세요" } });
  });

  it("a missing unit is reported", () => {
    expect(parseRow(row({ unit: "" })).errors.unit).toBe("단위를 입력하세요");
  });

  it("10000000001 is a unit price error", () => {
    expect(
      parseRow(row({ unitPrice: "10000000001" })).errors.unitPrice,
    ).toBeDefined();
    expect(parseRow(row({ unitPrice: "-5" })).errors.unitPrice).toBeDefined();
  });

  it("two valid rows produce the save body", () => {
    const res = toPayload(
      [
        row({
          name: "철거",
          unit: "식",
          quantity: "1",
          unitPrice: "1,200,000",
        }),
        row({ spec: "300×600", note: "자재 포함" }),
      ],
      "2027-01-31",
    );
    expect(res).toEqual({
      rowErrors: {},
      body: {
        validUntil: "2027-01-31",
        items: [
          { name: "철거", unit: "식", quantity: "1", unitPrice: 1200000 },
          {
            name: "타일",
            spec: "300×600",
            unit: "m²",
            quantity: "12.5",
            unitPrice: 45000,
            note: "자재 포함",
          },
        ],
      },
    });
  });

  it("a saved item opens with its unit price grouped", () => {
    const row = rowFromItem({
      position: 1,
      name: "철거",
      spec: null,
      unit: "식",
      quantity: "1",
      unitPrice: 1200000,
      amount: 1200000,
      note: null,
    });
    expect(row).toEqual({
      name: "철거",
      spec: "",
      unit: "식",
      quantity: "1",
      unitPrice: "1,200,000",
      note: "",
    });
    expect(parseRow(row).item?.unitPrice).toBe(1200000);
  });
});
