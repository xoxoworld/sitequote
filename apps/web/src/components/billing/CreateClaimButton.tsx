"use client";

import { useRef, useState, useTransition } from "react";
import { createClaim } from "@/app/(staff)/quotes/[id]/billing-actions";

/** Asks once, then makes the next round from today's progress. One key per opened confirm. */
export function CreateClaimButton(props: {
  quoteId: string;
  versionNo: number;
}) {
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const key = useRef("");

  const open = () => {
    key.current = crypto.randomUUID();
    setMessage(null);
    setConfirming(true);
  };
  const submit = () =>
    startTransition(async () => {
      const error = await createClaim(
        props.quoteId,
        props.versionNo,
        key.current,
      );
      setMessage(error);
      if (!error) setConfirming(false);
    });

  return (
    <div>
      {confirming ? (
        <span role="group" aria-label="기성 청구 확인">
          현재 진행률로 청구합니다. 만들까요?{" "}
          <button
            type="button"
            className="button"
            disabled={pending}
            onClick={submit}
            // The trigger unmounts on open; without this, keyboard focus falls to the page body.
            autoFocus
          >
            {pending ? "만드는 중…" : "청구 만들기"}
          </button>{" "}
          <button
            type="button"
            className="button-quiet"
            disabled={pending}
            onClick={() => setConfirming(false)}
          >
            그만두기
          </button>
        </span>
      ) : (
        <button type="button" className="button" onClick={open}>
          기성 청구 만들기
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
