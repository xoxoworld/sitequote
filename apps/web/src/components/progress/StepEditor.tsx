"use client";

import type { StepStatus, StepView } from "@sitequote/shared";
import { useState, useTransition } from "react";
import { saveStep } from "@/app/(staff)/quotes/[id]/progress-actions";
import {
  formFor,
  STATUS_LABEL,
  type StepForm,
  stepPatch,
} from "@/lib/progress-form";
import { report } from "./ProgressNotice";
import styles from "./progress.module.css";

/** Record a step's dates, status, percent and memo; owners and managers also rename it. */
export function StepEditor({
  step,
  canRename,
}: {
  step: StepView;
  canRename: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<StepForm>(() => formFor(step));
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const set = <K extends keyof StepForm>(key: K, value: StepForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  if (!open) {
    return (
      <button
        type="button"
        className="button-quiet"
        onClick={() => setOpen(true)}
      >
        기록
      </button>
    );
  }

  return (
    <form
      className={styles.editor}
      aria-label={`${step.name} 기록`}
      onSubmit={(e) => {
        e.preventDefault();
        const result = stepPatch(step, form);
        if (result === null) return setOpen(false);
        if ("error" in result) return setMessage(result.error);
        startTransition(async () => {
          const error = await saveStep(step.id, result.patch);
          report(error, setMessage);
          if (!error) setOpen(false);
        });
      }}
    >
      {canRename && (
        <label>
          공정 이름
          <input
            value={form.name}
            maxLength={100}
            onChange={(e) => set("name", e.target.value)}
          />
        </label>
      )}
      <label>
        시작일
        <input
          type="date"
          value={form.startDate}
          onChange={(e) => set("startDate", e.target.value)}
        />
      </label>
      <label>
        종료일
        <input
          type="date"
          value={form.endDate}
          onChange={(e) => set("endDate", e.target.value)}
        />
      </label>
      <label>
        상태
        <select
          value={form.status}
          onChange={(e) => set("status", e.target.value as StepStatus)}
        >
          {(Object.keys(STATUS_LABEL) as StepStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      <label>
        진행률(%)
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={100}
          step={1}
          value={form.percent}
          disabled={form.status !== "in_progress"}
          onChange={(e) => set("percent", e.target.value)}
        />
      </label>
      <label className={styles.wide}>
        메모 (직원만 봅니다)
        <textarea
          rows={3}
          maxLength={2000}
          value={form.memo}
          onChange={(e) => set("memo", e.target.value)}
        />
      </label>
      <div className={styles.editorButtons}>
        <button type="submit" disabled={pending}>
          저장
        </button>
        <button
          type="button"
          className="button-quiet"
          onClick={() => {
            setForm(formFor(step));
            setMessage(null);
            setOpen(false);
          }}
        >
          취소
        </button>
      </div>
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}
    </form>
  );
}
