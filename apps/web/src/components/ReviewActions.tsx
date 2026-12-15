"use client";

import type { VersionAction } from "@sitequote/shared";
import { useState, useTransition } from "react";
import { moveVersion, sendVersion, startNewVersion, withdrawVersion } from "@/app/(staff)/quotes/[id]/actions";
import styles from "./ReviewActions.module.css";
import { IssuedLink, SendForm } from "./SendPanel";
import { useUnsavedChanges } from "./UnsavedChanges";

/** Exactly the buttons the API allows this person on this version. */
export function ReviewActions(props: {
  quoteId: string;
  versionNo: number;
  allowed: VersionAction[];
  canStartNewVersion: boolean;
  /** The request's email, if it has one (the link is mailed there). */
  customerEmail: string | null;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  const { unsaved } = useUnsavedChanges();
  const [sending, setSending] = useState<"send" | "resend" | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [issued, setIssued] = useState<{ linkUrl: string; emailedTo: string | null } | null>(null);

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

  const send = (mode: "send" | "resend", email: string | undefined) =>
    startTransition(async () => {
      const result = await sendVersion(props.quoteId, props.versionNo, mode, email);
      setMessage(result.error);
      if (result.linkUrl) {
        setSending(null);
        setIssued({ linkUrl: result.linkUrl, emailedTo: result.emailed ? (email ?? props.customerEmail) : null });
      }
    });

  const can = (a: VersionAction) => props.allowed.includes(a);
  const any = (["submit", "approve", "reject", "send", "withdraw", "resend"] as const).some(can);
  if (!any && !props.canStartNewVersion && !message && !issued) return null;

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
        {can("send") && !sending && (
          <button type="button" disabled={pending} onClick={() => setSending("send")}>
            고객에게 발송
          </button>
        )}
        {can("resend") && !sending && (
          <button type="button" disabled={pending} onClick={() => setSending("resend")}>
            재발송
          </button>
        )}
        {can("withdraw") && !withdrawing && (
          <button type="button" className="button-danger" disabled={pending} onClick={() => setWithdrawing(true)}>
            회수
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
      {sending && (can("send") || can("resend")) && (
        <SendForm
          mode={sending}
          requestEmail={props.customerEmail}
          pending={pending}
          onSend={(email) => send(sending, email)}
          onCancel={() => setSending(null)}
        />
      )}
      {can("withdraw") && withdrawing && (
        <div className={styles.reject}>
          <p>회수하면 고객 링크가 바로 막힙니다.</p>
          <div className={styles.buttons}>
            <button
              type="button"
              className="button-danger"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  const error = await withdrawVersion(props.quoteId, props.versionNo);
                  if (!error) {
                    setWithdrawing(false);
                    setIssued(null);
                  }
                  return error;
                })
              }
            >
              회수하기
            </button>
            <button type="button" className="button-quiet" disabled={pending} onClick={() => setWithdrawing(false)}>
              취소
            </button>
          </div>
        </div>
      )}
      {issued && <IssuedLink linkUrl={issued.linkUrl} emailedTo={issued.emailedTo} />}
      {can("submit") && unsaved && <p className="muted">저장하지 않은 변경이 있습니다. 저장한 뒤 승인 요청하세요.</p>}
      <p role="status" className="error">
        {message}
      </p>
    </div>
  );
}
