"use client";

import type { PublicContractView } from "@sitequote/shared";
import { useState, useTransition } from "react";
import { acceptChange, declineChange } from "@/app/q/[token]/actions";
import { signedWon } from "@/lib/change-format";
import { formatDate, formatWon } from "@/lib/format";
import { ChangeLines } from "./changes/ChangeLines";
import styles from "./changes/changes.module.css";

type Pending = NonNullable<PublicContractView["pending"]>;

/**
 * Contract changes on the customer's link (stage 11): the change to decide on, then how the
 * contract got to today's total. The message lives here, not in the card: a change that was
 * withdrawn meanwhile takes its card away with the refresh.
 */
export function CustomerContract({ token, contract }: { token: string; contract: PublicContractView }) {
  const [message, setMessage] = useState<string | null>(null);
  const { pending, accepted } = contract;
  if (!pending && accepted.length === 0 && !message) return null;
  return (
    <section className={`${styles.box} ${styles.customer}`} aria-labelledby="customer-contract-heading">
      <h2 id="customer-contract-heading">계약 변경</h2>
      {pending && <PendingChange key={pending.changeNo} token={token} change={pending} onMessage={setMessage} />}
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}
      {accepted.length > 0 && (
        <>
          <ul className={styles.list}>
            <li className={styles.nums}>원래 계약 {formatWon(contract.originalTotal)}</li>
            {accepted.map((c) => (
              <li key={c.changeNo} className={`${styles.nums} ${styles.name}`}>
                변경 {c.changeNo} 승인 ({formatDate(c.decidedAt)}) · {c.title} · {signedWon(c.totalDelta)}
              </li>
            ))}
          </ul>
          <p className={styles.nums}>
            <strong>현재 계약 총액 {formatWon(contract.currentTotal)}</strong>
          </p>
        </>
      )}
    </section>
  );
}

/** Accept or decline; each asks once more before it counts, like the quote itself. */
function PendingChange(props: { token: string; change: Pending; onMessage: (message: string | null) => void }) {
  const { token, change } = props;
  const [mode, setMode] = useState<"choose" | "accept" | "decline">("choose");
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  const run = (fn: () => Promise<string | null>) => startTransition(async () => props.onMessage(await fn()));
  const go = (next: typeof mode) => {
    props.onMessage(null);
    setMode(next);
  };
  const back = (
    <button type="button" className="button-quiet" disabled={pending} onClick={() => go("choose")}>
      그만두기
    </button>
  );

  return (
    <div className={styles.change} role="group" aria-label={`변경 ${change.changeNo} 확인`}>
      <h3 className={styles.name}>
        변경 {change.changeNo} · {change.title}
      </h3>
      <p>업체가 보낸 변경 내용입니다. 확인하고 결정해 주세요.</p>
      <ChangeLines lines={change.lines} amounts={change} />
      {mode === "choose" && (
        <div className={styles.actions}>
          <button type="button" onClick={() => go("accept")}>
            변경 승인
          </button>
          <button type="button" className="button-quiet" onClick={() => go("decline")}>
            거절
          </button>
        </div>
      )}
      {mode === "accept" && (
        <>
          <p>승인하면 계약 총액이 {formatWon(change.totalAfter)}으로 바뀝니다.</p>
          <div className={styles.actions}>
            <button type="button" disabled={pending} autoFocus onClick={() => run(() => acceptChange(token, change.changeNo))}>
              승인하고 계약 변경
            </button>
            {back}
          </div>
        </>
      )}
      {mode === "decline" && (
        <form
          className={styles.editor}
          onSubmit={(e) => {
            e.preventDefault();
            run(() => declineChange(token, change.changeNo, reason));
          }}
        >
          <label className={styles.title}>
            거절 사유 (선택)
            <textarea value={reason} maxLength={200} rows={3} autoFocus onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className={styles.actions}>
            <button type="submit" className="button-danger" disabled={pending}>
              거절하기
            </button>
            {back}
          </div>
        </form>
      )}
    </div>
  );
}
