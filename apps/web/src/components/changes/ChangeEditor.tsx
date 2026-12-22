"use client";

import type { ContractChangeView, ContractView } from "@sitequote/shared";
import { useEffect, useId, useState, useTransition } from "react";
import { saveChange } from "@/app/(staff)/quotes/[id]/change-actions";
import { useUnsavedChanges } from "@/components/UnsavedChanges";
import {
  changePreview,
  type ChangeRow,
  emptyChangeRow,
  isBlankChangeRow,
  rowFromLine,
  toChangeBody,
} from "@/lib/change-format";
import { ChangeTotals } from "./ChangeLines";
import styles from "./changes.module.css";

type Props = {
  quoteId: string;
  versionNo: number;
  contract: ContractView;
  stepNames: string[];
};

/** The button that opens an empty change; the draft appears in the list once it is saved. */
export function CreateChange(props: Props) {
  const [open, setOpen] = useState(false);
  return open ? (
    <ChangeEditor {...props} change={null} onClose={() => setOpen(false)} />
  ) : (
    <p className={styles.create}>
      <button type="button" className="button" onClick={() => setOpen(true)}>
        변경 견적 만들기
      </button>
    </p>
  );
}

/** The author's draft: a title and one signed amount per trade, totalled as the server will. */
export function ChangeEditor({
  quoteId,
  versionNo,
  contract,
  stepNames,
  change,
  onClose,
}: Props & { change: ContractChangeView | null; onClose?: () => void }) {
  const [title, setTitle] = useState(change?.title ?? "");
  const [rows, setRows] = useState<ChangeRow[]>(() => [...(change?.lines.map(rowFromLine) ?? []), emptyChangeRow()]);
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const { setUnsaved } = useUnsavedChanges();
  const listId = useId();
  // Leaving the editor (submitted, or closed) drops the edits.
  useEffect(() => () => setUnsaved(false), [setUnsaved]);

  const changed = () => {
    setSaved(false);
    setUnsaved(true);
  };
  const update = (i: number, key: keyof ChangeRow, value: string) => {
    changed();
    setRows((prev) => {
      const next = prev.map((r, n) => (n === i ? { ...r, [key]: value } : r));
      // Typing into the last row opens a fresh one below it.
      return isBlankChangeRow(next[next.length - 1]!) ? next : [...next, emptyChangeRow()];
    });
  };
  const remove = (i: number) => {
    changed();
    setRows((prev) => (prev.length === 1 ? [emptyChangeRow()] : prev.filter((_, n) => n !== i)));
  };

  const save = () => {
    const result = toChangeBody(title, rows);
    if ("error" in result) return setMessage(result.error);
    startTransition(async () => {
      const error = await saveChange(quoteId, versionNo, change?.changeNo ?? null, result.body);
      setMessage(error);
      setSaved(error === null);
      if (error !== null) return;
      setUnsaved(false);
      onClose?.();
    });
  };

  return (
    <form
      className={styles.editor}
      aria-label={change ? `변경 ${change.changeNo} 편집` : "새 변경 견적"}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label className={styles.title}>
        제목
        <input
          value={title}
          maxLength={100}
          placeholder="예: 욕실 추가 공사"
          onChange={(e) => {
            changed();
            setTitle(e.target.value);
          }}
          // Only when the person just opened it: the button they pressed is gone.
          autoFocus={change === null}
        />
      </label>
      <datalist id={listId}>
        {stepNames.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <ol className={styles.rows}>
        {rows.map((row, i) => (
          <li key={i} className={styles.row}>
            <input
              aria-label={`${i + 1}행 공종`}
              placeholder="공종 (고르거나 새로 입력)"
              list={listId}
              maxLength={100}
              value={row.name}
              onChange={(e) => update(i, "name", e.target.value)}
            />
            <input
              aria-label={`${i + 1}행 금액`}
              placeholder="+/− 금액"
              className="num"
              value={row.amount}
              onChange={(e) => update(i, "amount", e.target.value)}
            />
            <input
              aria-label={`${i + 1}행 설명`}
              placeholder="설명 (고객에게 보입니다)"
              maxLength={200}
              value={row.description}
              onChange={(e) => update(i, "description", e.target.value)}
            />
            <button
              type="button"
              className="button-quiet"
              aria-label={`${i + 1}행 삭제`}
              disabled={isBlankChangeRow(row)}
              onClick={() => remove(i)}
            >
              ×
            </button>
          </li>
        ))}
      </ol>
      <p className={`muted ${styles.hint}`}>금액은 부가세를 뺀 공급가액입니다. 줄어드는 공종은 −를 붙여 주세요.</p>
      <ChangeTotals amounts={changePreview(contract, rows)} />
      <div className={styles.actions}>
        <button type="submit" disabled={pending}>
          {pending ? "저장 중…" : "저장"}
        </button>
        {onClose && (
          <button type="button" className="button-quiet" disabled={pending} onClick={onClose}>
            그만두기
          </button>
        )}
        <p role="status" className={message ? "error" : "muted"}>
          {message ?? (saved ? "저장했습니다." : "")}
        </p>
      </div>
    </form>
  );
}
