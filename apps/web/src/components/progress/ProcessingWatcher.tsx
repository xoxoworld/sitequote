"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

const EVERY_MS = 2000;
const MAX_TRIES = 15;

/**
 * While a photo is still being prepared, reload the section every 2 s (at most 15 times). The
 * section remounts this with a new key whenever the set of processing photos changes.
 */
export function ProcessingWatcher({ active }: { active: boolean }) {
  const router = useRouter();
  const tries = useRef(0);
  useEffect(() => {
    if (!active) {
      tries.current = 0;
      return;
    }
    if (tries.current >= MAX_TRIES) return;
    const timer = setTimeout(() => {
      tries.current += 1;
      router.refresh();
    }, EVERY_MS);
    return () => clearTimeout(timer);
  });
  return null;
}
