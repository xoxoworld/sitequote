import type { Metadata } from "next";
import type { PublicNotice, PublicQuoteView } from "@sitequote/shared";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CustomerDecision } from "@/components/CustomerDecision";
import { CustomerBilling } from "@/components/CustomerBilling";
import { CustomerContract } from "@/components/CustomerContract";
import { CustomerProgress } from "@/components/CustomerProgress";
import { DepositPanel } from "@/components/DepositPanel";
import { ItemsTable } from "@/components/ItemsTable";
import { LoadingNotice } from "@/components/waking/LoadingNotice";
import { RefreshWhenAwake } from "@/components/waking/RefreshWhenAwake";
import { formatIsoDate } from "@/lib/format";
import { isLinkToken } from "@/lib/link-token";
import { publicApi } from "@/lib/public-api";
import styles from "./customer.module.css";

export const metadata: Metadata = {
  title: "견적서 확인",
  robots: { index: false, follow: false },
};

const NOTICES: Record<PublicNotice, string> = {
  newer_version:
    "새 버전의 견적서가 있습니다. 업체에서 보낸 새 링크를 확인해 주세요.",
  expired: "유효기간이 지난 견적서입니다. 업체에 문의해 주세요.",
  declined: "거절하신 견적서입니다.",
};

/** The customer's link: no sign-in, the token is the key. */
export default function CustomerQuotePage(props: PageProps<"/q/[token]">) {
  return (
    <main className={styles.page}>
      <Suspense fallback={<LoadingNotice />}>
        <CustomerQuote {...props} />
      </Suspense>
    </main>
  );
}

async function CustomerQuote({ params }: PageProps<"/q/[token]">) {
  const { token } = await params;
  if (!isLinkToken(token)) notFound();
  const result = await publicApi<PublicQuoteView>(
    "GET",
    `/public/links/${token}`,
  );
  if (!result.ok) {
    if (result.status === 404) notFound();
    const refused = (
      <section className={styles.card}>
        <p role="alert" className={styles.notice}>
          {result.status === 429
            ? "요청이 많습니다. 잠시 후 다시 열어 주세요."
            : "견적서를 불러오지 못했습니다. 잠시 후 다시 열어 주세요."}
        </p>
      </section>
    );
    return result.status === 503 ? (
      <RefreshWhenAwake>{refused}</RefreshWhenAwake>
    ) : (
      refused
    );
  }
  const quote = result.data;
  const decided = quote.decidedAt ? formatIsoDate(quote.decidedAt) : null;
  const canDecide = quote.status === "sent" && !quote.notice;

  return (
    <>
      <header className={styles.header}>
        <p className={styles.company}>{quote.companyName}</p>
        <h1>견적서</h1>
        <p className={styles.meta}>
          <span className="tabular">{quote.quoteNumber}</span> ·{" "}
          {quote.versionNo}판 · {quote.customerName} 님
        </p>
      </header>

      {quote.notice && (
        <p role="status" className={styles.notice}>
          {NOTICES[quote.notice]}
        </p>
      )}
      {!quote.notice && quote.status === "accepted" && (
        <div role="status" className={styles.done}>
          <p>{decided}에 승인하셨습니다. 계약이 확정되었습니다.</p>
          {quote.pdf === "ready" ? (
            <a className="button" href={`/q/${token}/pdf`} download>
              견적서 PDF 내려받기
            </a>
          ) : (
            <p className="muted">
              PDF를 만들고 있습니다. 잠시 후 새로 고침해 주세요.
            </p>
          )}
        </div>
      )}
      {!quote.notice && quote.status === "changes_requested" && (
        <p role="status" className={styles.done}>
          {decided}에 수정을 요청하셨습니다. 업체가 새 견적서를 보내 드립니다.
        </p>
      )}

      {!quote.notice && quote.contract && (
        <CustomerContract token={token} contract={quote.contract} />
      )}

      {!quote.notice && quote.progress && (
        <CustomerProgress token={token} progress={quote.progress} />
      )}

      {!quote.notice && quote.billing && <CustomerBilling billing={quote.billing} />}

      <div className={styles.sheet}>
        <ItemsTable version={quote} />
      </div>

      {quote.payment && <DepositPanel token={token} deposit={quote.payment} />}

      {canDecide && <CustomerDecision token={token} />}

      <p className={styles.footnote}>
        이 링크는 견적서를 받은 분을 위한 주소입니다. 다른 사람에게 전달하지
        마세요.
      </p>
    </>
  );
}
