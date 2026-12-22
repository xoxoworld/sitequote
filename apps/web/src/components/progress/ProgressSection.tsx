import type { ProgressView } from "@sitequote/shared";
import { apiOrRedirect } from "@/lib/api";
import { formatIsoDate } from "@/lib/format";
import { dateRange, processingKey, STATUS_LABEL } from "@/lib/progress-form";
import { AddStepForm } from "./AddStepForm";
import { Meter } from "./Meter";
import { ProcessingWatcher } from "./ProcessingWatcher";
import { ProgressNotice } from "./ProgressNotice";
import { StepEditor } from "./StepEditor";
import { StepOrderControls } from "./StepOrderControls";
import { StepPhotos } from "./StepPhotos";
import styles from "./progress.module.css";

/**
 * The accepted version's construction steps on the staff quote screen. Everyone records dates,
 * status, percent, memo and photos; owners and managers also add, rename, move and delete steps.
 */
export async function ProgressSection({
  quoteId,
  canManage,
}: {
  quoteId: string;
  canManage: boolean;
}) {
  const progress = await apiOrRedirect<ProgressView>(
    "GET",
    `/quotes/${quoteId}/progress`,
  );
  const ids = progress.steps.map((s) => s.id);
  const processing = processingKey(progress.steps);

  return (
    <section className={styles.section} aria-labelledby="progress-heading">
      <div className={styles.head}>
        <h2 id="progress-heading">공정</h2>
        <Meter value={progress.overall} label="전체 진행률" />
      </div>
      <ProgressNotice />
      {progress.closedAt ? (
        <p className="muted">
          고객 진행 화면은 {formatIsoDate(progress.closedAt)}에 닫혔습니다.
          기록은 계속할 수 있습니다.
        </p>
      ) : progress.closesAt ? (
        <p className="muted">
          모든 공정이 완료되었습니다. 고객 진행 화면은{" "}
          {formatIsoDate(progress.closesAt)}까지 열립니다.
        </p>
      ) : null}

      {progress.steps.length === 0 ? (
        <p className="muted">공정이 없습니다.</p>
      ) : (
        <ol className={styles.steps}>
          {progress.steps.map((step, index) => (
            <li key={step.id} className={styles.step} data-step={step.name}>
              <div className={styles.stepHead}>
                <h3>{step.name}</h3>
                <span className={styles.status} data-status={step.status}>
                  {STATUS_LABEL[step.status]}
                </span>
                {canManage && (
                  <StepOrderControls
                    quoteId={quoteId}
                    ids={ids}
                    index={index}
                    name={step.name}
                    deletable={step.contractAmount === 0}
                  />
                )}
              </div>
              <p className={styles.meta}>
                <span className="tabular">
                  {dateRange(step.startDate, step.endDate) ?? "일정 없음"}
                </span>{" "}
                · 사진 {step.photos.length}장
              </p>
              <Meter value={step.percent} label={`${step.name} 진행률`} />
              {step.amountChanged && (
                <p className={styles.amountChanged}>
                  금액이 바뀌었습니다. 진행률을 확인해 주세요.
                </p>
              )}
              {step.memo && <p className={styles.memo}>메모: {step.memo}</p>}
              <StepEditor
                key={step.updatedAt}
                step={step}
                canRename={canManage}
              />
              <StepPhotos
                stepId={step.id}
                stepName={step.name}
                photos={step.photos}
              />
            </li>
          ))}
        </ol>
      )}
      {canManage && <AddStepForm quoteId={quoteId} />}
      <ProcessingWatcher key={processing} active={processing !== ""} />
    </section>
  );
}
