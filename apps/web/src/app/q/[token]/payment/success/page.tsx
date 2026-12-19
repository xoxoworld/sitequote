import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { DepositPanel } from "@/components/DepositPanel";
import { LoadingNotice } from "@/components/waking/LoadingNotice";
import { confirmDeposit } from "@/lib/deposit-confirm";
import { isLinkToken } from "@/lib/link-token";
import styles from "../../customer.module.css";

export const metadata: Metadata = {
  title: "결제 확인",
  robots: { index: false, follow: false },
};

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/** Where Toss sends the customer after approving: the payment is confirmed here, on the server. */
export default function PaymentSuccessPage(props: PageProps<"/q/[token]/payment/success">) {
  return (
    <main className={styles.page}>
      <Suspense fallback={<LoadingNotice />}>
        <Confirmed {...props} />
      </Suspense>
    </main>
  );
}

async function Confirmed({ params, searchParams }: PageProps<"/q/[token]/payment/success">) {
  const { token } = await params;
  if (!isLinkToken(token)) notFound();
  const query = await searchParams;
  const paymentKey = one(query.paymentKey);
  const orderId = one(query.orderId);
  const amount = Number(one(query.amount));
  const back = (
    <p>
      <a href={`/q/${token}`}>견적서로 돌아가기</a>
    </p>
  );

  if (!paymentKey || !orderId || !Number.isSafeInteger(amount) || amount <= 0) {
    return (
      <section className={styles.card}>
        <p role="alert">결제 정보를 확인하지 못했습니다.</p>
        {back}
      </section>
    );
  }
  // Repeating this call (refresh, back button, a second tab) is safe: the API confirms once.
  const outcome = await confirmDeposit(token, { paymentKey, orderId, amount });
  if (outcome.kind === "failed") {
    return (
      <section className={styles.card}>
        <p role="alert">{outcome.message}</p>
        {back}
      </section>
    );
  }
  return (
    <>
      <header className={styles.header}>
        <h1>계약금 결제</h1>
      </header>
      <DepositPanel token={token} deposit={outcome.deposit} />
      {back}
    </>
  );
}
