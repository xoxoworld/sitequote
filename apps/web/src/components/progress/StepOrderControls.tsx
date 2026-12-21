"use client";

import { useState, useTransition } from "react";
import {
  deleteStep,
  reorderSteps,
} from "@/app/(staff)/quotes/[id]/progress-actions";
import { moveStep } from "@/lib/progress-form";
import { report } from "./ProgressNotice";
import styles from "./progress.module.css";

/**
 * Move a step up or down, or delete it (asks once). Owners and managers only. A step with a
 * trade amount is not deletable (billing counts on it), so it has no delete button.
 */
export function StepOrderControls(props: {
  quoteId: string;
  ids: string[];
  index: number;
  name: string;
  deletable: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (fn: () => Promise<string | null>) =>
    startTransition(async () => {
      report(await fn(), setMessage);
    });
  const move = (by: -1 | 1) =>
    run(() =>
      reorderSteps(props.quoteId, moveStep(props.ids, props.index, by)),
    );
  const stepId = props.ids[props.index]!;

  return (
    <div className={styles.order}>
      <button
        type="button"
        className="button-quiet"
        aria-label={`${props.name} 위로`}
        disabled={pending || props.index === 0}
        onClick={() => move(-1)}
      >
        ↑
      </button>
      <button
        type="button"
        className="button-quiet"
        aria-label={`${props.name} 아래로`}
        disabled={pending || props.index === props.ids.length - 1}
        onClick={() => move(1)}
      >
        ↓
      </button>
      {!props.deletable ? null : confirming ? (
        <span className={styles.confirm}>
          공정과 사진이 모두 지워집니다.
          <button
            type="button"
            className="button-danger"
            disabled={pending}
            onClick={() => run(() => deleteStep(stepId))}
          >
            삭제하기
          </button>
          <button
            type="button"
            className="button-quiet"
            onClick={() => setConfirming(false)}
          >
            취소
          </button>
        </span>
      ) : (
        <button
          type="button"
          className="button-danger"
          aria-label={`${props.name} 삭제`}
          onClick={() => setConfirming(true)}
        >
          삭제
        </button>
      )}
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}
    </div>
  );
}
