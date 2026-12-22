import type { ChangeAmounts, ChangeLineView } from "@sitequote/shared";
import { signedWon } from "@/lib/change-format";
import { formatWon } from "@/lib/format";
import styles from "./changes.module.css";

/** A change's trades and what they add up to; staff and the customer see the same table. */
export function ChangeLines({ lines, amounts }: { lines: ChangeLineView[]; amounts: ChangeAmounts }) {
  return (
    <>
      <table className={styles.table}>
        <caption className="sr-only">바뀌는 공종</caption>
        <thead>
          <tr>
            <th scope="col">공종</th>
            <th scope="col">설명</th>
            <th scope="col" className="num">
              증감 (공급가액)
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.name}>
              <td className={styles.name}>{l.name}</td>
              <td className={styles.description}>{l.description}</td>
              <td className={`num ${styles.amount}`}>{signedWon(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ChangeTotals amounts={amounts} />
    </>
  );
}

export function ChangeTotals({ amounts }: { amounts: ChangeAmounts | null }) {
  const show = (key: keyof ChangeAmounts, format: (n: number) => string) => (amounts ? format(amounts[key]) : "—");
  return (
    <dl className={styles.totals} role="group" aria-label="변경 후 금액">
      <dt>공급가액 증감</dt>
      <dd className="num">{show("supplyDelta", signedWon)}</dd>
      <dt>부가세 증감</dt>
      <dd className="num">{show("vatDelta", signedWon)}</dd>
      <dt>총액 증감</dt>
      <dd className="num">{show("totalDelta", signedWon)}</dd>
      <dt className={styles.grand}>변경 후 총액</dt>
      <dd className={`num ${styles.grand}`}>{show("totalAfter", formatWon)}</dd>
    </dl>
  );
}
