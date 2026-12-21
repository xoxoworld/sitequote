"use client";

import type { BillingAction } from "@sitequote/shared";
import { useState, useTransition } from "react";
import {
  cancelClaim,
  markClaimPaid,
} from "@/app/(staff)/quotes/[id]/billing-actions";
import styles from "./billing.module.css";

/** Mark a round paid, or cancel the latest one with a reason. Only the buttons the API allows. */
export function ClaimActions(props: {
  quoteId: string;
  versionNo: number;
  claimId: string;
  round: number;
  allowed: BillingAction[];
}) {
  const [canceling, setCanceling] = useState(false);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (fn: () => Promise<string | null>) =>
    startTransition(async () => setMessage(await fn()));
  if (props.allowed.length === 0) return null;

  return (
    <div className={styles.actions}>
      {props.allowed.includes("mark_paid") && !canceling && (
        <button
          type="button"
          className="button"
          disabled={pending}
          onClick={() =>
            run(() =>
              markClaimPaid(props.quoteId, props.versionNo, props.claimId),
            )
          }
          aria-label={`${props.round}회차 입금 확인`}
        >
          입금 확인
        </button>
      )}
      {props.allowed.includes("cancel_claim") &&
        (canceling ? (
          <form
            className={styles.actions}
            onSubmit={(e) => {
              e.preventDefault();
              run(() =>
                cancelClaim(
                  props.quoteId,
                  props.versionNo,
                  props.claimId,
                  reason,
                ),
              );
            }}
          >
            <label>
              <span className="sr-only">{props.round}회차 취소 사유</span>
              <input
                value={reason}
                maxLength={200}
                placeholder="취소 사유"
                onChange={(e) => setReason(e.target.value)}
                // The cancel button unmounts on open; keyboard focus moves here instead.
                autoFocus
              />
            </label>
            <button
              type="submit"
              className="button-danger"
              disabled={pending || reason.trim() === ""}
            >
              취소하기
            </button>
            <button
              type="button"
              className="button-quiet"
              onClick={() => setCanceling(false)}
            >
              그만두기
            </button>
          </form>
        ) : (
          <button
            type="button"
            className="button-danger"
            onClick={() => setCanceling(true)}
            aria-label={`${props.round}회차 취소`}
          >
            취소
          </button>
        ))}
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}
    </div>
  );
}
