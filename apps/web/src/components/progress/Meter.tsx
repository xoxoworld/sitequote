import styles from "./progress.module.css";

/** A percent as a bar and a number. */
export function Meter({ value, label }: { value: number; label: string }) {
  return (
    <div className={styles.meter}>
      <div
        className={styles.track}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
      >
        <div className={styles.fill} style={{ width: `${value}%` }} />
      </div>
      <span className="tabular">{value}%</span>
    </div>
  );
}
