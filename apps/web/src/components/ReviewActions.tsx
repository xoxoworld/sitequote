"use client";

import type { VersionAction } from "@sitequote/shared";
import { useState, useTransition } from "react";
import { moveVersion, startNewVersion } from "@/app/(staff)/quotes/[id]/actions";
import styles from "./ReviewActions.module.css";
import { useUnsavedChanges } from "./UnsavedChanges";

/** Exactly the buttons the API allows this person on this version. */
export function ReviewActions(props: {
  quoteId: string;
  versionNo: number;
  allowed: VersionAction[];
  canStartNewVersion: boolean;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  const { unsaved } = useUnsavedChanges();

  const run = (fn: () => Promise<string | null>) =>
    startTransition(async () => {
      const error = await fn();
      setMessage(error);
      if (!error) {
        setRejecting(false);
        setReason("");
      }
    });
  const move = (action: "submit" | "approve" | "reject") => run(() => moveVersion(props.quoteId, props.versionNo, action, reason));

  const can = (a: VersionAction) => props.allowed.includes(a);
  if (!can("submit") && !can("approve") && !can("reject") && !props.canStartNewVersion && !message) return null;

  return (
    <div className={styles.bar}>
      <div className={styles.buttons}>
        {can("submit") && (
          <button type="button" disabled={pending || unsaved} onClick={() => move("submit")}>
            승인 요청
          </button>
        )}
        {can("approve") && (
          <button type="button" disabled={pending} onClick={() => move("approve")}>
            승인
          </button>
        )}
        {can("reject") && !rejecting && (
          <button type="button" className="button-danger" disabled={pending} onClick={() => setRejecting(true)}>
            반려
          </button>
        )}
        {props.canStartNewVersion && (
          <button type="button" className="button-quiet" disabled={pending} onClick={() => run(() => startNewVersion(props.quoteId))}>
            새 버전 만들기
          </button>
        )}
      </div>
      {can("reject") && rejecting && (
        <form
          className={styles.reject}
          onSubmit={(e) => {
            e.preventDefault();
            move("reject");
          }}
        >
          <label>
            <span>반려 사유</span>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} required minLength={1} maxLength={500} rows={3} />
          </label>
          <div className={styles.buttons}>
            <button type="submit" className="button-danger" disabled={pending || reason.trim() === ""}>
              반려하기
            </button>
            <button type="button" className="button-quiet" onClick={() => setRejecting(false)}>
              취소
            </button>
          </div>
        </form>
      )}
      {can("submit") && unsaved && <p className="muted">저장하지 않은 변경이 있습니다. 저장한 뒤 승인 요청하세요.</p>}
      <p role="status" className="error">
        {message}
      </p>
    </div>
  );
}
