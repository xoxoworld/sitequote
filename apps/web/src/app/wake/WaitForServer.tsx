"use client";

import { useEffect } from "react";
import { useAwake } from "@/components/waking/useAwake";
import { WakingNotice } from "@/components/waking/WakingNotice";

/** `next` is already checked to be a path on this site. */
export function WaitForServer({ next }: { next: string }) {
  const state = useAwake();
  useEffect(() => {
    if (state === "awake") window.location.replace(next);
  }, [state, next]);
  return state === "waking" || state === "failed" ? (
    <WakingNotice state={state} />
  ) : (
    <p className="muted">불러오는 중…</p>
  );
}
