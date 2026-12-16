"use client";

import { useEffect, useState } from "react";
import { GONE_MESSAGE } from "@/lib/action-messages";

const EVENT = "progress-notice";

/**
 * Shows an action's message locally, unless the step or photo is gone: that card is about to
 * disappear with the refresh, so the message goes to the section's notice instead.
 */
export function report(
  error: string | null,
  local: (message: string | null) => void,
) {
  if (error === GONE_MESSAGE) {
    local(null);
    window.dispatchEvent(new CustomEvent(EVENT, { detail: error }));
  } else {
    local(error);
  }
}

/** The section-level message that outlives a deleted step's card. */
export function ProgressNotice() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    const show = (e: Event) => setMessage((e as CustomEvent<string>).detail);
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  if (!message) return null;
  return (
    <p role="alert" className="error">
      {message}
    </p>
  );
}
