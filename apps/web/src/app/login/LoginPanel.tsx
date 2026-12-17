"use client";

import { useAwake } from "@/components/waking/useAwake";
import { WakingNotice } from "@/components/waking/WakingNotice";
import { DemoEntry } from "./DemoEntry";
import { LoginForm } from "./LoginForm";

/** The sign-in form and, where the demo is on, its one-click entry. Both wait for the server. */
export function LoginPanel({ next, demo }: { next: string; demo: boolean }) {
  const state = useAwake();
  const waking = state === "waking";
  return (
    <>
      <WakingNotice state={state} />
      <LoginForm next={next} waking={waking} />
      {demo && <DemoEntry next={next} waking={waking} />}
    </>
  );
}
