import type { PublicBilling } from "@sitequote/shared";
import { customerStatusLabel, deductionLine } from "@/lib/billing-format";
import { formatDate, formatWon } from "@/lib/format";
import { ClaimLines } from "./billing/ClaimLines";
import styles from "./billing/billing.module.css";

/** The progress claims on the customer's link: rounds, amounts and whether each is paid. */
export function CustomerBilling({ billing }: { billing: PublicBilling }) {
  if (billing.claims.length === 0) return null;
  return (
    <section className={styles.box} aria-labelledby="customer-billing-heading">
      <h2 id="customer-billing-heading">기성 청구</h2>
      <p className={styles.nums}>
        계약 총액 {formatWon(billing.summary.contractTotal)} · 청구 {formatWon(billing.summary.claimedGross)} · 입금{" "}
        {formatWon(billing.summary.paidAmount)}
      </p>
      <ol className={styles.rounds}>
        {billing.claims.map((c) => {
          const deduction = deductionLine(c.depositDeduction);
          return (
            <li key={c.round} className={styles.round} data-round={c.round}>
              <details>
                <summary>
                  <span className={styles.roundNo}>{c.round}회차</span>
                  <span>{formatDate(c.createdAt)}</span>
                  <span className="tabular">청구액 {formatWon(c.amountDue)}</span>
                  <span className={styles.status}>{customerStatusLabel(c.status)}</span>
                </summary>
                <ClaimLines lines={c.lines} />
                <p className={`muted ${styles.nums}`}>
                  기성 금액 {formatWon(c.gross)}
                  {deduction && ` · ${deduction}`} → {formatWon(c.amountDue)}
                </p>
              </details>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
