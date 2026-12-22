"use client";

import type { ChangeAction, ChangeStatus } from "@sitequote/shared";
import { useState, useTransition } from "react";
import { moveChange, type ChangeMove } from "@/app/(staff)/quotes/[id]/change-actions";
import { useUnsavedChanges } from "@/components/UnsavedChanges";
import styles from "./changes.module.css";

const CONFIRM = {
  send: {
    text: "고객이 받은 견적서 링크에 이 변경이 보입니다. 고객이 결정할 때까지 새 기성 청구는 만들 수 없습니다.",
    button: "발송하기",
  },
  discard: { text: "이 변경 견적을 버립니다. 되살릴 수 없고, 필요하면 새로 만들 수 있습니다.", button: "버리기" },
  withdraw: { text: "회수하면 고객이 더는 승인할 수 없습니다. 다시 보내려면 새 변경 견적을 만들어야 합니다.", button: "회수하기" },
} as const;

/** Exactly the buttons the API allows this person on this change. */
export function ChangeActions(props: {
  quoteId: string;
  versionNo: number;
  changeNo: number;
  status: ChangeStatus;
  allowed: ChangeAction[];
}) {
  const [open, setOpen] = useState<"reject" | "send" | "withdraw" | null>(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { unsaved } = useUnsavedChanges();
  const can = (a: ChangeAction) => props.allowed.includes(a);
  const label = (text: string) => `변경 ${props.changeNo} ${text}`;

  // Before it is sent, withdrawing only drops it: the customer has seen nothing.
  const withdrawal = props.status === "sent" ? "회수" : "버리기";
  const confirm = CONFIRM[open === "send" ? "send" : props.status === "sent" ? "withdraw" : "discard"];

  const move = (action: ChangeMove) =>
    startTransition(async () => {
      const error = await moveChange(props.quoteId, props.versionNo, props.changeNo, action, reason);
      setMessage(error);
      if (error) return;
      setOpen(null);
      setReason("");
    });
  const ask = (what: typeof open) => {
    setMessage(null);
    setOpen(what);
  };
  const cancel = (
    <button type="button" className="button-quiet" disabled={pending} onClick={() => ask(null)}>
      그만두기
    </button>
  );

  return (
    <div>
      {open === "reject" && can("reject") ? (
        <form
          className={styles.actions}
          onSubmit={(e) => {
            e.preventDefault();
            move("reject");
          }}
        >
          <input
            aria-label={label("반려 사유")}
            placeholder="반려 사유"
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            // The button that opened this is gone; keyboard focus moves here instead.
            autoFocus
          />
          <button type="submit" className="button-danger" disabled={pending || reason.trim() === ""}>
            반려하기
          </button>
          {cancel}
        </form>
      ) : (open === "send" || open === "withdraw") && can(open) ? (
        <div role="group" aria-label={label(open === "send" ? "발송 확인" : `${withdrawal} 확인`)}>
          <p>{confirm.text}</p>
          <div className={styles.actions}>
            <button
              type="button"
              className={open === "send" ? "button" : "button-danger"}
              disabled={pending}
              onClick={() => move(open)}
              autoFocus
            >
              {confirm.button}
            </button>
            {cancel}
          </div>
        </div>
      ) : (
        <div className={styles.actions}>
          {can("submit") && (
            <button type="button" aria-label={label("승인 요청")} disabled={pending || unsaved} onClick={() => move("submit")}>
              승인 요청
            </button>
          )}
          {can("approve") && (
            <button type="button" aria-label={label("승인")} disabled={pending} onClick={() => move("approve")}>
              승인
            </button>
          )}
          {can("reject") && (
            <button type="button" className="button-danger" aria-label={label("반려")} disabled={pending} onClick={() => ask("reject")}>
              반려
            </button>
          )}
          {can("send") && (
            <button type="button" aria-label={label("고객에게 발송")} disabled={pending} onClick={() => ask("send")}>
              고객에게 발송
            </button>
          )}
          {can("withdraw") && (
            <button type="button" className="button-danger" aria-label={label(withdrawal)} disabled={pending} onClick={() => ask("withdraw")}>
              {withdrawal}
            </button>
          )}
        </div>
      )}
      {can("submit") && unsaved && <p className="muted">저장하지 않은 변경이 있습니다. 저장한 뒤 승인 요청하세요.</p>}
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}
    </div>
  );
}
