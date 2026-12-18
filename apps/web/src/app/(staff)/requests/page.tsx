import type { Page, QuoteRequestView } from "@sitequote/shared";
import Link from "next/link";
import { Suspense } from "react";
import { PartnerBadge } from "@/components/PartnerBadge";
import { LoadingNotice } from "@/components/waking/LoadingNotice";
import { apiOrRedirect } from "@/lib/api";
import { formatDate, formatPhone } from "@/lib/format";
import styles from "../list.module.css";

export default function RequestsPage({ searchParams }: PageProps<"/requests">) {
  return (
    <>
      <div className={styles.head}>
        <h1>견적 요청</h1>
        <Link href="/requests/new" className="button">
          견적 요청 등록
        </Link>
      </div>
      <Suspense fallback={<LoadingNotice />}>
        <RequestTable searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function RequestTable({ searchParams }: Pick<PageProps<"/requests">, "searchParams">) {
  const { cursor } = await searchParams;
  const query = typeof cursor === "string" ? `?cursor=${encodeURIComponent(cursor)}` : "";
  const page = await apiOrRedirect<Page<QuoteRequestView>>("GET", `/quote-requests${query}`);

  if (page.items.length === 0 && !query) {
    return (
      <div className={styles.empty}>
        <p>아직 견적 요청이 없습니다. 첫 요청을 등록하세요.</p>
        <Link href="/requests/new" className="button">
          견적 요청 등록
        </Link>
      </div>
    );
  }
  return (
    <>
      <table>
        <thead>
          <tr>
            <th>고객</th>
            <th>연락처</th>
            <th>지역</th>
            <th>분야</th>
            <th>접수일</th>
            <th>견적서</th>
          </tr>
        </thead>
        <tbody>
          {page.items.map((r) => (
            <tr key={r.id}>
              <td>
                <Link href={`/requests/${r.id}`}>{r.customerName}</Link>
                {r.source === "integration" && <PartnerBadge />}
              </td>
              <td className="tabular">{formatPhone(r.customerPhone)}</td>
              <td>{r.region}</td>
              <td>{r.category}</td>
              <td className="tabular">{formatDate(r.createdAt)}</td>
              <td>{r.quoteId ? <Link href={`/quotes/${r.quoteId}`}>보기</Link> : <span className="muted">없음</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {page.nextCursor && (
        <p className={styles.more}>
          <Link href={`/requests?cursor=${encodeURIComponent(page.nextCursor)}`} className="button button-quiet">
            더 보기
          </Link>
        </p>
      )}
    </>
  );
}
