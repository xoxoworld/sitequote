"use client";

import { useEffect, useRef } from "react";
import { useAwake } from "@/components/waking/useAwake";
import { WakingNotice } from "@/components/waking/WakingNotice";
import styles from "@/components/waking/waking.module.css";

/**
 * Above the staff layout, which calls the API too. Most errors here mean the server fell asleep
 * between two clicks: wait and load again. With the server awake the error is real, so only the
 * person retries; an automatic retry would loop.
 */
export default function ErrorPage({ retry }: { retry: () => void }) {
  const state = useAwake();
  const slept = useRef(false);
  useEffect(() => {
    if (state === "waking") slept.current = true;
    if (state === "awake" && slept.current) {
      slept.current = false;
      retry();
    }
  }, [state, retry]);

  return (
    <main className={styles.page}>
      <WakingNotice state={state} />
      {state === "checking" && <p className="muted">불러오는 중…</p>}
      {state === "awake" && <p role="alert">화면을 불러오지 못했습니다.</p>}
      {(state === "awake" || state === "failed") && (
        <button type="button" onClick={() => retry()}>
          다시 시도
        </button>
      )}
    </main>
  );
}
