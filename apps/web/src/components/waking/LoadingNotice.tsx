"use client";

import { useEffect, useState } from "react";
import { WakingNotice } from "./WakingNotice";

const SLOW_MS = 3_000;

/** The fallback while a page waits for the API: a long wait means the server is waking up. */
export function LoadingNotice() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return slow ? (
    <WakingNotice state="waking" />
  ) : (
    <p className="muted">불러오는 중…</p>
  );
}
