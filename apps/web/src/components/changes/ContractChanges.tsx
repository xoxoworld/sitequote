import type { ContractChangesView } from "@sitequote/shared";
import { UnsavedChangesProvider } from "@/components/UnsavedChanges";
import { changeStatusLabel, signedWon } from "@/lib/change-format";
import { formatDateTime, formatWon } from "@/lib/format";
import { ChangeActions } from "./ChangeActions";
import { ChangeEditor, CreateChange } from "./ChangeEditor";
import { ChangeLines } from "./ChangeLines";
import styles from "./changes.module.css";

/** The accepted version's contract changes (stage 11): the contract now, and every change so far. */
export function ContractChanges({
  quoteId,
  versionNo,
  view,
}: {
  quoteId: string;
  versionNo: number;
  view: ContractChangesView;
}) {
  const { contract, changes } = view;
  const editor = { quoteId, versionNo, contract, stepNames: view.stepNames };
  return (
    <section className={styles.box} aria-labelledby="changes-heading">
      <h2 id="changes-heading">계약 변경</h2>
      <p className={styles.nums}>
        {contract.revision === 0
          ? `계약 총액 ${formatWon(contract.total)}`
          : `원래 계약 ${formatWon(contract.originalTotal)} → 현재 계약 총액 ${formatWon(contract.total)} (변경 ${contract.revision}회)`}
      </p>
      {changes.length > 0 && (
        <ol className={styles.list}>
          {changes.map((c) => {
            const editing = c.allowedActions.includes("save");
            const last = c.events.at(-1);
            return (
              <li key={c.changeNo} className={styles.change} data-change={c.changeNo} data-status={c.status}>
                <UnsavedChangesProvider key={c.status}>
                  <details open={["draft", "in_review", "ready_to_send", "sent"].includes(c.status)}>
                    <summary>
                      <span className={styles.no}>변경 {c.changeNo}</span>
                      <span className={styles.name}>{c.title}</span>
                      <span className="tabular">{signedWon(c.totalDelta)}</span>
                      <span className={styles.status}>{changeStatusLabel(c.status)}</span>
                    </summary>
                    <p className="muted">
                      작성 {c.authorName}
                      {c.decidedAt && ` · 고객 결정 ${formatDateTime(c.decidedAt)}`}
                    </p>
                    {c.status === "draft" && last?.action === "reject" && (
                      <p className={styles.note}>
                        반려됨 ({last.actorName}): {last.reason}
                      </p>
                    )}
                    {c.declineReason && <p className={styles.note}>거절 사유: {c.declineReason}</p>}
                    {editing ? <ChangeEditor {...editor} change={c} /> : <ChangeLines lines={c.lines} amounts={c} />}
                  </details>
                  {c.status === "sent" && (
                    <p className="muted">고객이 받은 견적서 링크에서 승인하거나 거절할 수 있습니다.</p>
                  )}
                  <ChangeActions
                    quoteId={quoteId}
                    versionNo={versionNo}
                    changeNo={c.changeNo}
                    status={c.status}
                    allowed={c.allowedActions}
                  />
                </UnsavedChangesProvider>
              </li>
            );
          })}
        </ol>
      )}
      {view.canCreate && <CreateChange key={changes.length} {...editor} />}
    </section>
  );
}
