import { STATUS_LABELS, type QuoteStatus } from "@sitequote/shared";
import styles from "./StatusTrack.module.css";

/** The stations a version passes; the last two arrive with customer links (stage 4). */
const STATIONS: { status: QuoteStatus; later?: true }[] = [
  { status: "draft" },
  { status: "in_review" },
  { status: "ready_to_send" },
  { status: "sent", later: true },
  { status: "accepted", later: true },
];

export function StatusTrack({ status }: { status: QuoteStatus }) {
  const current = STATIONS.findIndex((s) => s.status === status);
  return (
    <ol className={styles.track} aria-label="진행 상태">
      {STATIONS.map((station, i) => {
        const state = i < current ? "passed" : i === current ? "current" : station.later ? "later" : "ahead";
        return (
          <li
            key={station.status}
            className={styles.station}
            data-state={state}
            style={{ "--tone": `var(--status-${station.status}, var(--accent))` } as React.CSSProperties}
            aria-current={state === "current" ? "step" : undefined}
          >
            <span className={styles.dot} aria-hidden />
            <span className={styles.label}>{STATUS_LABELS[station.status]}</span>
          </li>
        );
      })}
    </ol>
  );
}
