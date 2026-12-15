import { STATUS_LABELS, type HistoryEntry } from "@sitequote/shared";
import { formatDateTime } from "@/lib/format";
import { historyActor, historyReason } from "@/lib/history-labels";
import styles from "./History.module.css";

export function History({ entries }: { entries: HistoryEntry[] }) {
  if (entries.length === 0) return <p className="muted">아직 기록이 없습니다.</p>;
  return (
    <ol className={styles.list}>
      {entries.map((e, i) => (
        <li key={i} className={styles.entry}>
          <span className={styles.meta}>
            {historyActor(e.action, e.actor)} · <span className="tabular">{formatDateTime(e.createdAt)}</span>
          </span>
          <span>
            {STATUS_LABELS[e.fromStatus]} → {STATUS_LABELS[e.toStatus]}
            {e.selfApproved && <span className={styles.flag}>단독 승인</span>}
          </span>
          {e.reason && <q className={styles.reason}>{historyReason(e.action, e.reason)}</q>}
        </li>
      ))}
    </ol>
  );
}
