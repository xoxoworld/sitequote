import type { PublicProgressView } from "@sitequote/shared";
import { completionNote } from "@/lib/customer-progress";
import { dateRange, STATUS_LABEL } from "@/lib/progress-form";
import styles from "./CustomerProgress.module.css";

/** The contracted job's progress on the customer's link: steps, percents and photos. */
export function CustomerProgress({
  token,
  progress,
}: {
  token: string;
  progress: PublicProgressView;
}) {
  const note = completionNote(progress);
  const photo = (id: string, size: "view" | "thumb") =>
    `/q/${token}/photos/${id}/${size}`;

  return (
    <section className={styles.progress} aria-labelledby="progress-heading">
      <h2 id="progress-heading">공사 진행</h2>
      <Bar value={progress.overall} label="전체 진행률" />
      {note && (
        <p role="status" className={styles.note}>
          {note}
        </p>
      )}
      {progress.steps.length > 0 && (
        <ol className={styles.steps}>
          {progress.steps.map((step) => {
            const dates = dateRange(step.startDate, step.endDate);
            return (
              <li key={step.id} className={styles.step} data-step={step.name}>
                <div className={styles.stepHead}>
                  <h3>{step.name}</h3>
                  <span className={styles.status} data-status={step.status}>
                    {STATUS_LABEL[step.status]}
                  </span>
                </div>
                {dates && <p className={`${styles.dates} tabular`}>{dates}</p>}
                <Bar value={step.percent} label={`${step.name} 진행률`} />
                {step.photos.length > 0 && (
                  <ul
                    className={styles.photos}
                    aria-label={`${step.name} 사진`}
                  >
                    {step.photos.map((p, n) => (
                      <li key={p.id}>
                        <a
                          href={photo(p.id, "view")}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element -- private, streamed per request */}
                          <img
                            src={photo(p.id, "thumb")}
                            alt={`${step.name} 사진 ${n + 1}`}
                            loading="lazy"
                            width={400}
                            height={400}
                          />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function Bar({ value, label }: { value: number; label: string }) {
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
