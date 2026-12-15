"use client";

import { computeTotals, type ItemView } from "@sitequote/shared";
import { useEffect, useState, useTransition } from "react";
import { saveContent } from "@/app/(staff)/quotes/[id]/actions";
import { formatWon } from "@/lib/format";
import { emptyRow, isBlank, parseRow, rowFromItem, toPayload, type Row, type RowErrors } from "@/lib/items-form";
import styles from "./Items.module.css";
import { useUnsavedChanges } from "./UnsavedChanges";

/** Totals as the server will compute them, or null while any row is incomplete or over the cap. */
function previewTotals(rows: Row[]) {
  const parsed = rows.filter((r) => !isBlank(r)).map(parseRow);
  if (parsed.some((p) => !p.item)) return null;
  try {
    return computeTotals(parsed.map((p) => p.item!));
  } catch {
    return null;
  }
}

export function ItemsEditor(props: { quoteId: string; versionNo: number; items: ItemView[]; validUntil: string }) {
  const [rows, setRows] = useState<Row[]>(() => [...props.items.map(rowFromItem), emptyRow()]);
  const [validUntil, setValidUntil] = useState(props.validUntil);
  const [rowErrors, setRowErrors] = useState<Record<number, RowErrors>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const { setUnsaved } = useUnsavedChanges();
  // A remount starts again from the saved rows; leaving (no longer editable) drops the edits.
  useEffect(() => () => setUnsaved(false), [setUnsaved]);
  const changed = () => {
    setSaved(false);
    setUnsaved(true);
  };

  const update = (i: number, key: keyof Row, value: string) => {
    changed();
    setRows((prev) => {
      const next = prev.map((r, n) => (n === i ? { ...r, [key]: value } : r));
      // Typing into the last row opens a fresh one below it.
      return isBlank(next[next.length - 1]!) ? next : [...next, emptyRow()];
    });
  };
  const remove = (i: number) => {
    changed();
    setRows((prev) => (prev.length === 1 ? [emptyRow()] : prev.filter((_, n) => n !== i)));
    setRowErrors({});
  };

  const totals = previewTotals(rows);
  const amount = (row: Row) => {
    if (isBlank(row)) return "";
    const p = parseRow(row);
    if (!p.item) return "—";
    try {
      return formatWon(Number(computeTotals([p.item]).lines[0]));
    } catch {
      return "—";
    }
  };

  const save = () => {
    const payload = toPayload(rows, validUntil);
    setRowErrors(payload.rowErrors);
    if (!payload.body) {
      setMessage("표시한 칸을 고친 뒤 저장하세요.");
      return;
    }
    const body = payload.body;
    startTransition(async () => {
      const error = await saveContent(props.quoteId, props.versionNo, body);
      setMessage(error);
      setSaved(error === null);
      if (error === null) setUnsaved(false);
    });
  };

  const cell = (i: number, key: keyof Row, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => {
    const error = rowErrors[i]?.[key];
    return (
      <td>
        <input
          aria-label={`${i + 1}행 ${label}`}
          value={rows[i]![key]}
          onChange={(e) => update(i, key, e.target.value)}
          aria-invalid={error ? true : undefined}
          title={error}
          className={error ? styles.invalid : undefined}
          {...extra}
        />
        {error && <span className={styles.cellError}>{error}</span>}
      </td>
    );
  };

  return (
    <section className={styles.sheet} aria-label="견적 항목 편집">
      <table className={styles.table}>
        <thead>
          <tr>
            <th className={styles.colName}>공종</th>
            <th>규격</th>
            <th className={styles.colUnit}>단위</th>
            <th className={`num ${styles.colQty}`}>수량</th>
            <th className={`num ${styles.colPrice}`}>단가</th>
            <th className={`num ${styles.colAmount}`}>금액</th>
            <th>비고</th>
            <th className={styles.colTools}>
              <span className="sr-only">행 삭제</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {cell(i, "name", "공종")}
              {cell(i, "spec", "규격")}
              {cell(i, "unit", "단위")}
              {cell(i, "quantity", "수량", { inputMode: "decimal", className: rowErrors[i]?.quantity ? `num ${styles.invalid}` : "num" })}
              {cell(i, "unitPrice", "단가", { inputMode: "numeric", className: rowErrors[i]?.unitPrice ? `num ${styles.invalid}` : "num" })}
              <td className={`num ${styles.amount}`}>{amount(row)}</td>
              {cell(i, "note", "비고")}
              <td>
                {!isBlank(row) && (
                  <button type="button" className={`button-quiet ${styles.remove}`} onClick={() => remove(i)} aria-label={`${i + 1}행 삭제`}>
                    ×
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={styles.addRow}>
        <button type="button" className="button-quiet" onClick={() => setRows((prev) => [...prev, emptyRow()])}>
          행 추가
        </button>
      </p>

      <div className={styles.footer}>
        <label className={styles.validity}>
          <span>유효기한</span>
          <input type="date" value={validUntil} onChange={(e) => { changed(); setValidUntil(e.target.value); }} required />
        </label>
        <Totals totals={totals} />
      </div>

      <div className={styles.actions}>
        <button type="button" onClick={save} disabled={pending}>
          {pending ? "저장 중…" : "저장"}
        </button>
        <p role="status" className={message ? "error" : "muted"}>
          {message ?? (saved ? "저장했습니다." : "")}
        </p>
      </div>
    </section>
  );
}

export function Totals({ totals }: { totals: { subtotal: bigint | number; vat: bigint | number; total: bigint | number } | null }) {
  const show = (v: bigint | number | undefined) => (totals && v !== undefined ? formatWon(Number(v)) : "—");
  return (
    <dl className={styles.totals}>
      <dt>공급가액</dt>
      <dd className="num">{show(totals?.subtotal)}</dd>
      <dt>부가세</dt>
      <dd className="num">{show(totals?.vat)}</dd>
      <dt className={styles.grand}>합계</dt>
      <dd className={`num ${styles.grand}`}>{show(totals?.total)}</dd>
    </dl>
  );
}
