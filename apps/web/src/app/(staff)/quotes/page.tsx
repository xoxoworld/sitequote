import type { Page, QuoteListItem } from "@sitequote/shared";
import Link from "next/link";
import { Suspense } from "react";
import { StatusBadge } from "@/components/StatusBadge";
import { LoadingNotice } from "@/components/waking/LoadingNotice";
import { apiOrRedirect } from "@/lib/api";
import { formatDate, formatWon } from "@/lib/format";
import styles from "../list.module.css";

export default function QuotesPage({ searchParams }: PageProps<"/quotes">) {
  return (
    <>
      <div className={styles.head}>
        <h1>견적서</h1>
      </div>
      <Suspense fallback={<LoadingNotice />}>
        <QuoteTable searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function QuoteTable({ searchParams }: Pick<PageProps<"/quotes">, "searchParams">) {
  const { cursor } = await searchParams;
  const query = typeof cursor === "string" ? `?cursor=${encodeURIComponent(cursor)}` : "";
  const page = await apiOrRedirect<Page<QuoteListItem>>("GET", `/quotes${query}`);
  if (page.items.length === 0 && !query) {
    return (
      <div className={styles.empty}>
        <p>아직 견적서가 없습니다. 견적 요청에서 견적서를 만드세요.</p>
        <Link href="/requests" className="button">
          견적 요청 보기
        </Link>
      </div>
    );
  }
  return (
    <>
      <table>
        <thead>
          <tr>
            <th>번호</th>
            <th>고객</th>
            <th>상태</th>
            <th className="num">합계</th>
            <th>작성일</th>
          </tr>
        </thead>
        <tbody>
          {page.items.map((q) => (
            <tr key={q.id}>
              <td className="tabular">
                <Link href={`/quotes/${q.id}`}>{q.number}</Link>
              </td>
              <td>{q.customerName}</td>
              <td>
                {q.liveVersion ? (
                  <StatusBadge status={q.liveVersion.status} />
                ) : q.progress ? (
                  <span className={styles.progress}>
                    <StatusBadge status="accepted" />{" "}
                    <span className="tabular">{q.progress.completed ? "완료" : `진행 ${q.progress.overall}%`}</span>
                  </span>
                ) : (
                  <span className="muted">없음</span>
                )}
              </td>
              <td className="num">
                {q.liveVersion ? formatWon(q.liveVersion.total) : q.progress ? formatWon(q.progress.total) : "—"}
              </td>
              <td className="tabular">{formatDate(q.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {page.nextCursor && (
        <p className={styles.more}>
          <Link href={`/quotes?cursor=${encodeURIComponent(page.nextCursor)}`} className="button button-quiet">
            더 보기
          </Link>
        </p>
      )}
    </>
  );
}
