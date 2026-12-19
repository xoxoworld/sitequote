"use client";

import type { DepositView, RefundView } from "@sitequote/shared";
import { useRef, useState, useTransition } from "react";
import { refundDeposit } from "@/app/(staff)/quotes/[id]/actions";
import { depositLabel, refundKey, type RefundAttempt } from "@/lib/deposit";
import { formatDateTime, formatWon } from "@/lib/format";
import styles from "./DepositStaffPanel.module.css";

const RESULT: Record<RefundView["status"], string> = {
  requested: "처리 중",
  done: "완료",
  failed: "실패",
};

/** The deposit of an accepted version for staff: what was paid, every refund, and the refund form. */
export function DepositStaffPanel(props: {
  quoteId: string;
  versionNo: number;
  deposit: DepositView;
  /** The API allows this person to refund (owners and managers). */
  canRefund: boolean;
}) {
  const { deposit } = props;
  const balance = deposit.amount - deposit.refundedAmount;
  const refundable = props.canRefund && balance > 0 && deposit.status !== "unpaid" && deposit.status !== "processing";
  const [step, setStep] = useState<"closed" | "form" | "confirm">("closed");
  // The last submit of this form: its key is reused while the body is unchanged (a retry or a
  // double click), and dropped when the form opens again. A ref, so a second click sees it at once.
  const last = useRef<RefundAttempt | null>(null);
  const [amount, setAmount] = useState(String(balance));
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const open = () => {
    last.current = null;
    setAmount(String(balance));
    setReason("");
    setMessage(null);
    setStep("form");
  };
  const value = Number(amount);
  const valid = Number.isInteger(value) && value >= 1 && value <= balance && reason.trim() !== "";

  const submit = () =>
    startTransition(async () => {
      const body = { amount: value, reason: reason.trim() };
      const key = refundKey(last.current, body.amount, body.reason, () => crypto.randomUUID());
      last.current = { ...body, key };
      const form = new FormData();
      form.set("amount", amount);
      form.set("reason", body.reason);
      form.set("key", key);
      const error = await refundDeposit(props.quoteId, props.versionNo, form);
      setMessage(error);
      if (!error) setStep("closed");
    });

  return (
    <section className={styles.box} aria-label="계약금">
      <div className={styles.row}>
        <h2>계약금(10%)</h2>
        <span className={styles.status}>{depositLabel(deposit.status)}</span>
      </div>
      <p className={`${styles.amount} tabular`}>{formatWon(deposit.amount)}</p>
      {deposit.paidAt && <p className="muted">결제 시각 {formatDateTime(deposit.paidAt)}</p>}
      {deposit.refundedAmount > 0 && (
        <p className="muted">
          환불 금액 {formatWon(deposit.refundedAmount)} · 남은 금액 {formatWon(balance)}
        </p>
      )}
      {deposit.receiptUrl && (
        <p>
          <a href={deposit.receiptUrl} target="_blank" rel="noopener noreferrer">
            영수증 보기
          </a>
        </p>
      )}

      {deposit.refunds.length > 0 && (
        <table className={styles.table}>
          <caption className="sr-only">환불 내역</caption>
          <thead>
            <tr>
              <th>금액</th>
              <th>사유</th>
              <th>처리한 사람</th>
              <th>시각</th>
              <th>결과</th>
            </tr>
          </thead>
          <tbody>
            {deposit.refunds.map((r) => (
              <tr key={r.id}>
                <td className="tabular">{formatWon(r.amount)}</td>
                <td>{r.reason}</td>
                <td>{r.source === "external" ? "Toss에서 직접 취소" : (r.actorName ?? "-")}</td>
                <td>{formatDateTime(r.createdAt)}</td>
                <td>
                  {RESULT[r.status]}
                  {r.status === "failed" && r.error ? ` (${r.error})` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {refundable && step === "closed" && (
        <div>
          <button type="button" className="button-danger" onClick={open}>
            환불하기
          </button>
        </div>
      )}
      {refundable && step === "form" && (
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) setStep("confirm");
          }}
        >
          <label>
            <span>환불 금액(원)</span>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={balance}
              step={1}
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            <span>환불 사유</span>
            <input type="text" required maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className={styles.buttons}>
            <button type="submit" disabled={!valid}>
              다음
            </button>
            <button type="button" className="button-quiet" onClick={() => setStep("closed")}>
              취소
            </button>
          </div>
        </form>
      )}
      {refundable && step === "confirm" && (
        <div className={styles.form}>
          <p role="status">{formatWon(value)}을 환불합니다. 되돌릴 수 없습니다.</p>
          <div className={styles.buttons}>
            <button type="button" className="button-danger" disabled={pending} onClick={submit}>
              환불 확인
            </button>
            <button type="button" className="button-quiet" disabled={pending} onClick={() => setStep("form")}>
              돌아가기
            </button>
          </div>
        </div>
      )}
      {message && (
        <p role="alert" className={styles.error}>
          {message}
        </p>
      )}
    </section>
  );
}
