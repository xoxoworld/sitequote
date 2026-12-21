import type { BillingLineView } from "@sitequote/shared";
import { formatWon } from "@/lib/format";
import styles from "./billing.module.css";

/** A round's trades: amount, percent, what is claimed so far and what this round adds. */
export function ClaimLines({ lines }: { lines: BillingLineView[] }) {
  return (
    <div className={styles.scroll}>
      <table className={`${styles.table} tabular`}>
        <caption className="sr-only">공종별 내역</caption>
        <thead>
          <tr>
            <th scope="col">공종</th>
            <th scope="col">공종 금액</th>
            <th scope="col">진행률</th>
            <th scope="col">누적 기성</th>
            <th scope="col">이번 기성</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.stepId}>
              <td>{l.tradeName}</td>
              <td>{formatWon(l.tradeAmount)}</td>
              <td>{l.percent}%</td>
              <td>{formatWon(l.cumulativeSupply)}</td>
              <td>{formatWon(l.thisSupply)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
