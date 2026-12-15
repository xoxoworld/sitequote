"use client";

import { DECLINE_REASON_LABELS, DECLINE_REASONS } from "@sitequote/shared";
import { useState, useTransition } from "react";
import { acceptQuote, declineQuote, requestChanges } from "@/app/q/[token]/actions";
import styles from "./CustomerDecision.module.css";

type Mode = "choose" | "accept" | "changes" | "decline";

/** The customer's three choices; each asks once more before it counts. */
export function CustomerDecision({ token }: { token: string }) {
  const [mode, setMode] = useState<Mode>("choose");
  const [reason, setReason] = useState("");
  const [declineReason, setDeclineReason] = useState("");
  const [detail, setDetail] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (fn: () => Promise<string | null>) =>
    startTransition(async () => {
      setMessage(await fn());
    });
  const back = () => {
    setMode("choose");
    setMessage(null);
  };

  return (
    <section className={styles.box} aria-label="견적서에 대한 결정">
      {mode === "choose" && (
        <>
          <h2>견적서를 확인하셨나요?</h2>
          <div className={styles.buttons}>
            <button type="button" onClick={() => setMode("accept")}>
              승인
            </button>
            <button type="button" className="button-quiet" onClick={() => setMode("changes")}>
              수정 요청
            </button>
            <button type="button" className="button-quiet" onClick={() => setMode("decline")}>
              거절
            </button>
          </div>
        </>
      )}

      {mode === "accept" && (
        <>
          <h2>승인하면 계약이 확정됩니다.</h2>
          <p className="muted">승인한 뒤에는 이 견적서의 내용이 바뀌지 않습니다.</p>
          <div className={styles.buttons}>
            <button type="button" disabled={pending} onClick={() => run(() => acceptQuote(token))}>
              승인하고 계약 확정
            </button>
            <button type="button" className="button-quiet" disabled={pending} onClick={back}>
              취소
            </button>
          </div>
        </>
      )}

      {mode === "changes" && (
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault();
            run(() => requestChanges(token, reason));
          }}
        >
          <label>
            <span>바꾸고 싶은 내용</span>
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={1000} rows={4} />
          </label>
          <div className={styles.buttons}>
            <button type="submit" disabled={pending || reason.trim() === ""}>
              수정 요청 보내기
            </button>
            <button type="button" className="button-quiet" disabled={pending} onClick={back}>
              취소
            </button>
          </div>
        </form>
      )}

      {mode === "decline" && (
        <form
          className={styles.form}
          onSubmit={(e) => {
            e.preventDefault();
            run(() => declineQuote(token, declineReason, declineReason === "other" ? detail : undefined));
          }}
        >
          <fieldset>
            <legend>거절하는 이유</legend>
            {DECLINE_REASONS.map((r) => (
              <label key={r} className={styles.choice}>
                <input
                  type="radio"
                  name="decline-reason"
                  value={r}
                  checked={declineReason === r}
                  onChange={() => setDeclineReason(r)}
                />
                {DECLINE_REASON_LABELS[r]}
              </label>
            ))}
          </fieldset>
          {declineReason === "other" && (
            <label>
              <span>기타 사유</span>
              <textarea value={detail} onChange={(e) => setDetail(e.target.value)} required maxLength={500} rows={3} />
            </label>
          )}
          <div className={styles.buttons}>
            <button
              type="submit"
              className="button-danger"
              disabled={pending || !declineReason || (declineReason === "other" && detail.trim() === "")}
            >
              거절하기
            </button>
            <button type="button" className="button-quiet" disabled={pending} onClick={back}>
              취소
            </button>
          </div>
        </form>
      )}

      <p role="status" className="error">
        {message}
      </p>
    </section>
  );
}
