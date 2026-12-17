"use client";

import { useEffect, useState } from "react";
import { watchAwake, type AwakeState } from "@/lib/awake";

async function isAwake(): Promise<boolean> {
  const res = await fetch("/wake/status", { cache: "no-store" });
  return ((await res.json()) as { awake?: unknown }).awake === true;
}

/** Follows the API server from the moment the component appears until it is awake. */
export function useAwake(): AwakeState {
  const [state, setState] = useState<AwakeState>("checking");
  useEffect(() => {
    const stop = new AbortController();
    void watchAwake({
      check: isAwake,
      onState: setState,
      signal: stop.signal,
    });
    return () => stop.abort();
  }, []);
  return state;
}
