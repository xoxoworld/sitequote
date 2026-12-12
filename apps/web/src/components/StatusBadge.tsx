import { STATUS_LABELS, type QuoteStatus } from "@sitequote/shared";
import styles from "./StatusBadge.module.css";

export function StatusBadge({ status }: { status: QuoteStatus }) {
  return (
    <span className={styles.badge} style={{ "--tone": `var(--status-${status}, var(--muted))` } as React.CSSProperties}>
      {STATUS_LABELS[status]}
    </span>
  );
}
