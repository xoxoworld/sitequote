import type { BillingView } from "@sitequote/shared";
import { api } from "@/lib/api";
import {
  claimStatusLabel,
  cumulativePercent,
  deductionLine,
} from "@/lib/billing-format";
import { formatDate, formatWon } from "@/lib/format";
import { ClaimActions } from "./ClaimActions";
import { ClaimLines } from "./ClaimLines";
import { CreateClaimButton } from "./CreateClaimButton";
import styles from "./billing.module.css";

/**
 * Progress claims of the accepted version (stage 10). Hidden when billing is off (404); a
 * billing that does not answer leaves the rest of the screen as it is.
 */
export async function BillingSection({
  quoteId,
  versionNo,
  changeWithCustomer,
}: {
  quoteId: string;
  versionNo: number;
  /** The customer is deciding on a contract change: no new round until then (stage 11). */
  changeWithCustomer: boolean;
}) {
  const result = await api<BillingView>(
    "GET",
    `/quotes/${quoteId}/versions/${versionNo}/billing`,
  );
  if (!result.ok) return null;
  const view = result.data;

  return (
    <section className={styles.box} aria-labelledby="billing-heading">
      <div className={styles.row}>
        <h2 id="billing-heading">기성 청구</h2>
        {view.available && view.allowedActions.includes("create_claim") && (
          <CreateClaimButton quoteId={quoteId} versionNo={versionNo} />
        )}
        {view.available && changeWithCustomer && (
          <p className="muted">고객이 검토 중인 변경 견적이 있습니다. 결정된 뒤에 청구할 수 있습니다.</p>
        )}
      </div>
      {!view.available ? (
        <p role="status" className="muted">
          청구 서비스를 깨우는 중입니다. 잠시 뒤 새로 고침해 주세요.
        </p>
      ) : (
        <>
          <p className={styles.nums}>
            계약 총액 {formatWon(view.summary.contractTotal)} · 누적 기성{" "}
            {formatWon(view.summary.claimedGross)} (
            {cumulativePercent(
              view.summary.claimedGross,
              view.summary.contractTotal,
            )}
            ) · 입금 {formatWon(view.summary.paidAmount)}
          </p>
          {view.claims.length === 0 ? (
            <p className="muted">아직 청구한 회차가 없습니다.</p>
          ) : (
            <ol className={styles.rounds}>
              {view.claims.map((c) => {
                const deduction = deductionLine(c.depositDeduction);
                return (
                  <li
                    key={c.id}
                    className={styles.round}
                    data-status={c.status}
                    data-round={c.round}
                  >
                    <details>
                      <summary>
                        <span className={styles.roundNo}>{c.round}회차</span>
                        <span>{formatDate(c.createdAt)}</span>
                        <span className="tabular">
                          청구액 {formatWon(c.amountDue)}
                        </span>
                        <span className={styles.status}>
                          {claimStatusLabel(c.status)}
                          {c.paidAt && ` ${formatDate(c.paidAt)}`}
                        </span>
                      </summary>
                      <ClaimLines lines={c.lines} />
                      <p className={`muted ${styles.nums}`}>
                        공급가액 {formatWon(c.supply)} · 부가세{" "}
                        {formatWon(c.vat)}
                        {deduction && ` · ${deduction}`} →{" "}
                        {formatWon(c.amountDue)}
                      </p>
                      {c.cancelReason && (
                        <p className="muted">취소 사유: {c.cancelReason}</p>
                      )}
                    </details>
                    <ClaimActions
                      quoteId={quoteId}
                      versionNo={versionNo}
                      claimId={c.id}
                      round={c.round}
                      allowed={c.allowedActions}
                    />
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
