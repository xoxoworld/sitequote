"use client";

import { useCallback, useEffect, useState } from "react";
import { watchAwake, type AwakeState } from "@/lib/awake";

async function isAwake(): Promise<boolean> {
  const res = await fetch("/wake/status", { cache: "no-store" });
  return ((await res.json()) as { awake?: unknown }).awake === true;
}

/** Follows the API server from the moment the component appears until it is awake. */
export function useAwake(): AwakeState {
  return useAwakeAgain()[0];
}

/** The same, and a function to start over when a later call finds the server asleep again. */
export function useAwakeAgain(): [AwakeState, () => void] {
  const [round, setRound] = useState(0);
  const [state, setState] = useState<AwakeState>("checking");
  useEffect(() => {
    const stop = new AbortController();
    void watchAwake({
      check: isAwake,
      onState: setState,
      signal: stop.signal,
      // The first time an awake server must not flash the notice; later it is known to sleep.
      delayMs: round === 0 ? undefined : 0,
    });
    return () => stop.abort();
  }, [round]);
  return [state, useCallback(() => setRound((n) => n + 1), [])];
}
