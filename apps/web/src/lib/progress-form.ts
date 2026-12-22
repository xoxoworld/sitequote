import type { PatchStepBody, StepStatus, StepView } from "@sitequote/shared";

export const STATUS_LABEL: Record<StepStatus, string> = {
  pending: "대기",
  in_progress: "진행 중",
  done: "완료",
};

/** The step editor's fields, as the inputs hold them (strings). */
export type StepForm = {
  name: string;
  startDate: string;
  endDate: string;
  status: StepStatus;
  percent: string;
  memo: string;
};

export function formFor(step: StepView): StepForm {
  return {
    name: step.name,
    startDate: step.startDate ?? "",
    endDate: step.endDate ?? "",
    status: step.status,
    percent: String(step.percent),
    memo: step.memo ?? "",
  };
}

/**
 * The PATCH body for what changed in the editor, an error to show instead, or null when nothing
 * changed. While the result is 진행 중 the percent is sent with any status change, so reopening a
 * finished step never keeps 100 by accident.
 */
export function stepPatch(
  step: StepView,
  form: StepForm,
): { patch: PatchStepBody } | { error: string } | null {
  const was = formFor(step);
  const patch: PatchStepBody = {};

  const name = form.name.trim();
  if (name !== was.name) {
    if (!name) return { error: "공정 이름을 입력해 주세요." };
    if (name.length > 100) return { error: "공정 이름은 100자까지입니다." };
    patch.name = name;
  }

  if (form.startDate && form.endDate && form.startDate > form.endDate) {
    return { error: "시작일이 종료일보다 늦습니다." };
  }
  if (form.startDate !== was.startDate)
    patch.startDate = form.startDate || null;
  if (form.endDate !== was.endDate) patch.endDate = form.endDate || null;

  if (form.status !== was.status) patch.status = form.status;
  if (
    form.status === "in_progress" &&
    (form.status !== was.status ||
      form.percent !== was.percent ||
      // Saving the same percent answers "the amount changed" (stage 11).
      step.amountChanged)
  ) {
    const percent = Number(form.percent);
    if (
      form.percent.trim() === "" ||
      !Number.isInteger(percent) ||
      percent < 0 ||
      percent > 100
    ) {
      return { error: "진행률은 0~100 사이 정수입니다." };
    }
    patch.percent = percent;
  }

  const memo = form.memo.trim() ? form.memo : "";
  if (memo.length > 2000) return { error: "메모는 2,000자까지입니다." };
  if (memo !== was.memo) patch.memo = memo || null;

  return Object.keys(patch).length === 0 ? null : { patch };
}

/** The ids with the one at `index` moved one place up (-1) or down (1); the ends stay put. */
export function moveStep(ids: string[], index: number, by: -1 | 1): string[] {
  const to = index + by;
  if (to < 0 || to >= ids.length) return ids;
  const next = [...ids];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

/** "2027-01-04 ~ 2027-01-10", one open end ("2027-01-04 ~", "~ 2027-01-10"), or null. */
export function dateRange(
  start: string | null,
  end: string | null,
): string | null {
  if (start && end) return `${start} ~ ${end}`;
  if (start) return `${start} ~`;
  if (end) return `~ ${end}`;
  return null;
}

/**
 * The ids of every photo still being prepared, sorted; empty when none is. The section's polling
 * restarts whenever this changes, so a new upload gets its own refresh budget.
 */
export function processingKey(steps: Pick<StepView, "photos">[]): string {
  return steps
    .flatMap((s) =>
      s.photos.filter((p) => p.state === "processing").map((p) => p.id),
    )
    .sort()
    .join(",");
}
