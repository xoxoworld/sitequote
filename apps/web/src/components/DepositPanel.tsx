"use client";

import type { PublicDeposit } from "@sitequote/shared";
import { useState, useTransition } from "react";
import { startDepositPayment } from "@/app/q/[token]/actions";
import { depositLabel, PROCESSING_COPY, TEST_PAYMENT_NOTE, tossWindowMessage } from "@/lib/deposit";
import { formatDateTime, formatWon } from "@/lib/format";
import styles from "./DepositPanel.module.css";

/** The 10% deposit of an accepted quote: pay it, wait for it, or see what was paid and refunded. */
export function DepositPanel({ token, deposit }: { token: string; deposit: PublicDeposit }) {
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const pay = () =>
    startTransition(async () => {
      setMessage(null);
      const order = await startDepositPayment(token);
      if ("error" in order) {
        setMessage(order.error);
        return;
      }
      try {
        // The SDK is loaded only now, on the click, so the page itself ships without it.
        const { ANONYMOUS, loadTossPayments } = await import("@tosspayments/tosspayments-sdk");
        const toss = await loadTossPayments(order.clientKey);
        const base = `${window.location.origin}/q/${token}/payment`;
        await toss.payment({ customerKey: ANONYMOUS }).requestPayment({
          method: "CARD",
          amount: { currency: "KRW", value: order.amount },
          orderId: order.orderId,
          orderName: order.orderName,
          customerName: order.customerName,
          successUrl: `${base}/success`,
          failUrl: `${base}/fail`,
          // Payment runs on test keys only; without this the window still asks for a real card app.
          sandbox: { paymentResult: "SUCCESS" },
        });
      } catch (error) {
        // Closing the window without paying also lands here (or on the fail page): nothing was charged.
        setMessage(tossWindowMessage(error));
      }
    });

  return (
    <section className={styles.box} aria-label="계약금">
      <div className={styles.row}>
        <h2>계약금(10%)</h2>
        <span className={styles.status}>{depositLabel(deposit.status)}</span>
      </div>
      <p className={`${styles.amount} tabular`}>{formatWon(deposit.amount)}</p>

      {deposit.status === "unpaid" && (
        <>
          <div>
            <button type="button" disabled={pending} onClick={pay}>
              계약금 결제하기
            </button>
          </div>
          <p className="muted">{TEST_PAYMENT_NOTE}</p>
        </>
      )}
      {deposit.status === "processing" && <p role="status">{PROCESSING_COPY}</p>}
      {(deposit.status === "paid" ||
        deposit.status === "partially_refunded" ||
        deposit.status === "refunded") && (
        <>
          {deposit.paidAt && <p className="muted">결제 시각 {formatDateTime(deposit.paidAt)}</p>}
          {deposit.refundedAmount > 0 && (
            <p className="muted">환불 금액 {formatWon(deposit.refundedAmount)}</p>
          )}
          {deposit.receiptUrl && (
            <p>
              <a href={deposit.receiptUrl} target="_blank" rel="noopener noreferrer">
                영수증 보기
              </a>
            </p>
          )}
        </>
      )}
      {message && (
        <p role="alert" className={styles.error}>
          {message}
        </p>
      )}
    </section>
  );
}
