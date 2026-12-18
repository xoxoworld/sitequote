import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { isLinkToken } from "@/lib/link-token";
import { tossFailMessage } from "@/lib/deposit";
import styles from "../../customer.module.css";

export const metadata: Metadata = {
  title: "결제 실패",
  robots: { index: false, follow: false },
};

/** Where Toss sends the customer after a cancel or a refusal. Nothing is confirmed from here. */
export default function PaymentFailPage(props: PageProps<"/q/[token]/payment/fail">) {
  return (
    <main className={styles.page}>
      <Suspense fallback={null}>
        <Failed {...props} />
      </Suspense>
    </main>
  );
}

async function Failed({ params, searchParams }: PageProps<"/q/[token]/payment/fail">) {
  const { token } = await params;
  if (!isLinkToken(token)) notFound();
  const code = (await searchParams).code;
  return (
    <section className={styles.card}>
      <p role="alert">{tossFailMessage(typeof code === "string" ? code : null)}</p>
      <p>
        <a href={`/q/${token}`}>견적서로 돌아가기</a>
      </p>
    </section>
  );
}
