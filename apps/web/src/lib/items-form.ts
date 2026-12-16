import {
  MAX_UNIT_PRICE,
  type ItemView,
  type SaveContentBody,
} from "@sitequote/shared";

/** One editor row, exactly as typed. */
export type Row = {
  name: string;
  spec: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  note: string;
};
export type RowErrors = Partial<Record<keyof Row, string>>;
type Item = SaveContentBody["items"][number];

const QUANTITY = /^\d{1,9}(\.\d{1,3})?$/;

export const emptyRow = (): Row => ({
  name: "",
  spec: "",
  unit: "",
  quantity: "",
  unitPrice: "",
  note: "",
});

/** A saved item as editor text; the unit price grouped as people type it. */
export function rowFromItem(item: ItemView): Row {
  return {
    name: item.name,
    spec: item.spec ?? "",
    unit: item.unit,
    quantity: item.quantity,
    unitPrice: item.unitPrice.toLocaleString("ko-KR"),
    note: item.note ?? "",
  };
}

export function isBlank(row: Row): boolean {
  return Object.values(row).every((v) => v.trim() === "");
}

/** Checks one row; an item only when the row has no errors. Unit prices may carry commas. */
export function parseRow(row: Row): { item?: Item; errors: RowErrors } {
  const errors: RowErrors = {};
  const name = row.name.trim();
  const unit = row.unit.trim();
  const quantity = row.quantity.trim();
  const priceText = row.unitPrice.replace(/[,\s]/g, "");
  if (!name) errors.name = "공종명을 입력하세요";
  if (!unit) errors.unit = "단위를 입력하세요";
  if (!QUANTITY.test(quantity))
    errors.quantity = "수량은 소수 셋째 자리까지 숫자로 입력하세요";
  const unitPrice = Number(priceText);
  if (!/^\d+$/.test(priceText) || unitPrice > MAX_UNIT_PRICE) {
    errors.unitPrice = "단가는 0원부터 100억 원까지 숫자로 입력하세요";
  }
  if (Object.keys(errors).length > 0) return { errors };
  const spec = row.spec.trim();
  const note = row.note.trim();
  return {
    errors,
    item: {
      name,
      ...(spec && { spec }),
      unit,
      quantity,
      unitPrice,
      ...(note && { note }),
    },
  };
}

/** The save body, or the errors by row index. Fully blank rows are dropped. */
export function toPayload(
  rows: Row[],
  validUntil: string,
): { body?: SaveContentBody; rowErrors: Record<number, RowErrors> } {
  const rowErrors: Record<number, RowErrors> = {};
  const items: Item[] = [];
  rows.forEach((row, i) => {
    if (isBlank(row)) return;
    const parsed = parseRow(row);
    if (parsed.item) items.push(parsed.item);
    else rowErrors[i] = parsed.errors;
  });
  return Object.keys(rowErrors).length > 0
    ? { rowErrors }
    : { body: { validUntil, items }, rowErrors };
}
