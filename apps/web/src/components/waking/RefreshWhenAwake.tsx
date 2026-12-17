"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useAwake } from "./useAwake";
import { WakingNotice } from "./WakingNotice";

const REFRESH_MS = 5_000;

/**
 * Stands in for a page whose API call got no answer: waits for the server and loads the page
 * again. `children` is what to say when the server is up and the page still does not come.
 */
export function RefreshWhenAwake({ children }: { children: ReactNode }) {
  const router = useRouter();
  const state = useAwake();
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (state !== "awake") return;
    router.refresh();
    const timer = setTimeout(() => setStuck(true), REFRESH_MS);
    return () => clearTimeout(timer);
  }, [state, router]);

  if (stuck) return children;
  if (state === "checking" || state === "awake")
    return <p className="muted">불러오는 중…</p>;
  return <WakingNotice state={state} />;
}
