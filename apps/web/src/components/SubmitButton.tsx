"use client";

import { useFormStatus } from "react-dom";

/** A submit button that is disabled while its form's action runs, so one click sends one request. */
export function SubmitButton({ children, pendingText, className }: { children: React.ReactNode; pendingText?: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className={className}>
      {pending && pendingText ? pendingText : children}
    </button>
  );
}
