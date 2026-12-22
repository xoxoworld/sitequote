import type { ContractChangesView, QuoteDetail, QuoteStatus, VersionView } from "@sitequote/shared";
import Link from "next/link";
import { Suspense } from "react";
import { BillingSection } from "@/components/billing/BillingSection";
import { ContractChanges } from "@/components/changes/ContractChanges";
import { DepositStaffPanel } from "@/components/DepositStaffPanel";
import { History } from "@/components/History";
import { ItemsEditor } from "@/components/ItemsEditor";
import { ItemsTable } from "@/components/ItemsTable";
import { ProgressSection } from "@/components/progress/ProgressSection";
import { ReviewActions } from "@/components/ReviewActions";
import { UnsavedChangesProvider } from "@/components/UnsavedChanges";
import { StatusBadge } from "@/components/StatusBadge";
import { StatusTrack } from "@/components/StatusTrack";
import { LoadingNotice } from "@/components/waking/LoadingNotice";
import { api, apiOrRedirect } from "@/lib/api";
import { formatPhone } from "@/lib/format";
import { getMe } from "@/lib/me";
import styles from "./quote.module.css";

const LIVE: QuoteStatus[] = ["draft", "in_review", "ready_to_send", "sent"];

export default function QuotePage(props: PageProps<"/quotes/[id]">) {
  return (
    <Suspense fallback={<LoadingNotice />}>
      <Quote {...props} />
    </Suspense>
  );
}

async function Quote({ params, searchParams }: PageProps<"/quotes/[id]">) {
  const [{ id }, { v }] = await Promise.all([params, searchParams]);
  const quote = await apiOrRedirect<QuoteDetail>("GET", `/quotes/${id}`);
  const latest = quote.versions.at(-1)!;
  const live = quote.versions.find((x) => LIVE.includes(x.status));
  const asked = Number(typeof v === "string" ? v : NaN);
  const versionNo = quote.versions.some((x) => x.versionNo === asked) ? asked : (live ?? latest).versionNo;
  const version = await apiOrRedirect<VersionView>("GET", `/quotes/${id}/versions/${versionNo}`);
  const accepted = version.status === "accepted";
  // An API deployed after this page has no such route yet: the rest of the quote still shows.
  const result = accepted
    ? await api<ContractChangesView>("GET", `/quotes/${id}/versions/${versionNo}/changes`)
    : null;
  const changes = result?.ok ? result.data : null;

  return (
    <>
      <p>
        <Link href="/quotes">← 견적서</Link>
      </p>
      <header className={styles.header}>
        <div>
          <h1 className="tabular">{quote.number}</h1>
          <p className={styles.customer}>
            {quote.request.customerName} · <span className="tabular">{formatPhone(quote.request.customerPhone)}</span> ·{" "}
            <Link href={`/requests/${quote.request.id}`}>견적 요청 보기</Link>
          </p>
        </div>
        <StatusBadge status={version.status} />
      </header>

      <nav className={styles.tabs} aria-label="버전">
        {quote.versions.map((x) => (
          <Link
            key={x.versionNo}
            href={`/quotes/${id}?v=${x.versionNo}`}
            className={styles.tab}
            aria-current={x.versionNo === versionNo ? "page" : undefined}
          >
            {x.versionNo}판
          </Link>
        ))}
      </nav>

      <div className={styles.track}>
        {version.status === "superseded" ? (
          <p className="muted">대체됨 — {latest.versionNo}판이 새로 만들어졌습니다.</p>
        ) : (
          <StatusTrack status={version.status} />
        )}
      </div>

      <p className={styles.author}>
        작성 {version.author.name}
      </p>

      <UnsavedChangesProvider key={versionNo}>
      {version.allowedActions.includes("edit") ? (
        <ItemsEditor
          key={`${id}-${versionNo}-${version.history.length}`}
          quoteId={id}
          versionNo={versionNo}
          items={version.items}
          validUntil={version.validUntil}
        />
      ) : (
        <ItemsTable version={version} />
      )}

      <div className={styles.review}>
        <ReviewActions
          key={versionNo}
          quoteId={id}
          versionNo={versionNo}
          allowed={version.allowedActions}
          canStartNewVersion={quote.canStartNewVersion && versionNo === latest.versionNo}
          customerEmail={quote.request.customerEmail}
        />
      </div>
      {version.status === "accepted" && (
        <p className={styles.pdf}>
          {version.pdf === "ready" ? (
            <a className="button" href={`/files/quotes/${id}/${versionNo}`} download>
              PDF 내려받기
            </a>
          ) : (
            <span className="muted">PDF 준비 중입니다. 잠시 후 새로 고침하세요.</span>
          )}
        </p>
      )}
      </UnsavedChangesProvider>

      {version.status === "accepted" && version.deposit && (
        <DepositStaffPanel
          key={`${versionNo}-${version.deposit.refunds.length}-${version.deposit.status}`}
          quoteId={id}
          versionNo={versionNo}
          deposit={version.deposit}
          canRefund={version.allowedActions.includes("refund")}
        />
      )}

      {changes && <ContractChanges quoteId={id} versionNo={versionNo} view={changes} />}
      {accepted && !changes && (
        <p role="status" className="muted">
          계약 변경을 불러오지 못했습니다. 잠시 뒤 새로 고침해 주세요.
        </p>
      )}

      {version.status === "accepted" && <ProgressSection quoteId={id} canManage={await canManageSteps()} />}

      {version.status === "accepted" && (
        // Billing may be asleep (up to 5 s): the rest of the quote does not wait for it.
        <Suspense fallback={null}>
          <BillingSection
            quoteId={id}
            versionNo={versionNo}
            changeWithCustomer={!!changes?.changes.some((c) => c.status === "sent")}
          />
        </Suspense>
      )}

      <section className={styles.history}>
        <h2>이력</h2>
        <History entries={version.history} />
      </section>
    </>
  );
}

/** Owners and managers add, rename, move and delete steps; the API enforces the same rule. */
async function canManageSteps(): Promise<boolean> {
  const me = await getMe();
  return me.role === "owner" || me.role === "manager";
}
