import { changeTotals, type ChangeAmounts, type ChangeLineView, type ChangeStatus } from "@sitequote/shared";
import { formatWon } from "./format";

const STATUS: Record<ChangeStatus, string> = {
  draft: "작성중",
  in_review: "내부검토",
  ready_to_send: "발송대기",
  sent: "고객검토",
  accepted: "승인됨",
  declined: "거절됨",
  withdrawn: "회수됨",
};

export const changeStatusLabel = (s: ChangeStatus) => STATUS[s];

/** +300,000원 or −300,000원 (a real minus sign, U+2212). */
export function signedWon(n: number): string {
  if (n === 0) return formatWon(0);
  return `${n > 0 ? "+" : "−"}${formatWon(Math.abs(n))}`;
}

/** One editor row, exactly as typed. */
export type ChangeRow = { name: string; amount: string; description: string };
export type ChangeBody = {
  title: string;
  lines: { name: string; amount: number; description?: string }[];
};

const MAX_AMOUNT = 1_000_000_000_000;
const MAX_LINES = 50;

export const emptyChangeRow = (): ChangeRow => ({ name: "", amount: "", description: "" });
export const isBlankChangeRow = (r: ChangeRow) => !r.name.trim() && !r.amount.trim() && !r.description.trim();

export function rowFromLine(l: ChangeLineView): ChangeRow {
  return { name: l.name, amount: l.amount.toLocaleString("ko-KR"), description: l.description ?? "" };
}

/** A typed amount: commas, spaces, 원 and either minus sign are fine. Null unless a whole number other than 0. */
export function parseSignedWon(text: string): number | null {
  const plain = text.replace(/[,\s]/g, "").replace(/원$/, "").replace("−", "-");
  if (!/^[+-]?\d+$/.test(plain)) return null;
  const n = Number(plain);
  return n === 0 || Math.abs(n) > MAX_AMOUNT ? null : n;
}

/** The save body, or the first thing to fix. Fully blank rows are dropped. */
export function toChangeBody(title: string, rows: ChangeRow[]): { body: ChangeBody } | { error: string } {
  const name = title.trim();
  if (!name) return { error: "제목을 입력해 주세요." };
  const lines: ChangeBody["lines"] = [];
  for (const [i, row] of rows.entries()) {
    if (isBlankChangeRow(row)) continue;
    const trade = row.name.trim();
    if (!trade) return { error: `${i + 1}행: 공종을 입력해 주세요.` };
    const amount = parseSignedWon(row.amount);
    if (amount === null) return { error: `${i + 1}행: 금액은 0이 아닌 정수로 입력해 주세요. 줄어들면 −를 붙입니다.` };
    if (lines.some((l) => l.name === trade)) return { error: "같은 공종은 한 줄에만 적어 주세요." };
    const description = row.description.trim();
    lines.push({ name: trade, amount, ...(description && { description }) });
  }
  if (lines.length === 0) return { error: "바뀌는 공종을 하나 이상 적어 주세요." };
  if (lines.length > MAX_LINES) return { error: `한 변경에는 ${MAX_LINES}줄까지 적을 수 있습니다.` };
  return { body: { title: name, lines } };
}

/** What the server will compute from these rows, or null while an amount is missing. */
export function changePreview(
  contract: { supply: number; vat: number; total: number },
  rows: ChangeRow[],
): ChangeAmounts | null {
  const amounts = rows.filter((r) => !isBlankChangeRow(r)).map((r) => parseSignedWon(r.amount));
  if (amounts.length === 0 || amounts.includes(null)) return null;
  const t = changeTotals(
    { supply: BigInt(contract.supply), vat: BigInt(contract.vat), total: BigInt(contract.total) },
    amounts.map((a) => ({ amount: BigInt(a!) })),
  );
  return {
    supplyDelta: Number(t.supplyDelta),
    vatDelta: Number(t.vatDelta),
    totalDelta: Number(t.totalDelta),
    supplyAfter: Number(t.supplyAfter),
    vatAfter: Number(t.vatAfter),
    totalAfter: Number(t.totalAfter),
  };
}
