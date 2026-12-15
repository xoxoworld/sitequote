"use client";

import { useState } from "react";
import styles from "./SendPanel.module.css";

/** Before sending: the address the link goes to, or a field to add one (optional). */
export function SendForm(props: {
  mode: "send" | "resend";
  requestEmail: string | null;
  pending: boolean;
  onSend: (email: string | undefined) => void;
  onCancel: () => void;
}) {
  const [email, setEmail] = useState("");
  return (
    <form
      className={styles.panel}
      onSubmit={(e) => {
        e.preventDefault();
        props.onSend(props.requestEmail ? undefined : email.trim() || undefined);
      }}
    >
      {props.requestEmail ? (
        <p>
          고객 이메일 <strong>{props.requestEmail}</strong>로 링크를 보냅니다.
        </p>
      ) : (
        <label>
          <span>고객 이메일 (선택)</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="off" />
          <small className="muted">이메일이 없으면 링크만 만듭니다. 링크를 복사해 문자나 메신저로 보내 주세요.</small>
        </label>
      )}
      <div className={styles.buttons}>
        <button type="submit" disabled={props.pending}>
          {props.mode === "send" ? "링크 발급하고 보내기" : "새 링크로 재발송"}
        </button>
        <button type="button" className="button-quiet" disabled={props.pending} onClick={props.onCancel}>
          취소
        </button>
      </div>
    </form>
  );
}

/** After sending: the link, shown once, with a copy button. */
export function IssuedLink({ linkUrl, emailedTo }: { linkUrl: string; emailedTo: string | null }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={styles.panel} role="status">
      <p>
        {emailedTo
          ? `고객 이메일(${emailedTo})로 보냈습니다.`
          : "이메일이 없어 메일은 보내지 않았습니다. 링크를 복사해 문자나 메신저로 보내 주세요."}
      </p>
      <div className={styles.copy}>
        <input readOnly value={linkUrl} aria-label="고객 링크" onFocus={(e) => e.currentTarget.select()} />
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(linkUrl);
            setCopied(true);
          }}
        >
          {copied ? "복사했습니다" : "링크 복사"}
        </button>
      </div>
      <small className="muted">이 링크는 지금만 볼 수 있습니다. 다시 필요하면 회수한 뒤 재발송하세요.</small>
    </div>
  );
}
