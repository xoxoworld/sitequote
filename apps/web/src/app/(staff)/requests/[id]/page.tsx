import type { QuoteRequestView } from "@sitequote/shared";
import Link from "next/link";
import { Suspense } from "react";
import { PartnerBadge } from "@/components/PartnerBadge";
import { SubmitButton } from "@/components/SubmitButton";
import { LoadingNotice } from "@/components/waking/LoadingNotice";
import { apiOrRedirect } from "@/lib/api";
import { formatDate, formatPhone } from "@/lib/format";
import listStyles from "../../list.module.css";
import styles from "./request.module.css";
import { createQuote } from "./actions";

export default function RequestPage({ params }: PageProps<"/requests/[id]">) {
  return (
    <Suspense fallback={<LoadingNotice />}>
      <RequestDetail params={params} />
    </Suspense>
  );
}

async function RequestDetail({ params }: Pick<PageProps<"/requests/[id]">, "params">) {
  const { id } = await params;
  const r = await apiOrRedirect<QuoteRequestView>("GET", `/quote-requests/${id}`);
  return (
    <>
      <p>
        <Link href="/requests">← 견적 요청</Link>
      </p>
      <div className={listStyles.head}>
        <h1>
          {r.customerName}
          {r.source === "integration" && <PartnerBadge />}
        </h1>
        {r.quoteId ? (
          <Link href={`/quotes/${r.quoteId}`} className="button">
            견적서 보기
          </Link>
        ) : (
          <form action={createQuote.bind(null, r.id)}>
            <SubmitButton pendingText="만드는 중…">견적서 만들기</SubmitButton>
          </form>
        )}
      </div>
      <dl className={styles.facts}>
        <dt>연락처</dt>
        <dd className="tabular">{formatPhone(r.customerPhone)}</dd>
        <dt>이메일</dt>
        <dd>{r.customerEmail ?? <span className="muted">없음</span>}</dd>
        <dt>공사 지역</dt>
        <dd>{r.region}</dd>
        <dt>공사 분야</dt>
        <dd>{r.category}</dd>
        <dt>접수일</dt>
        <dd>{formatDate(r.createdAt)}</dd>
      </dl>
      <h2 className={styles.subhead}>공사 내용</h2>
      <p className={styles.description}>{r.description}</p>
    </>
  );
}
