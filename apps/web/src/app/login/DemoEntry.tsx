"use client";

import type { Role } from "@sitequote/shared";
import { useActionState, useEffect } from "react";
import { signInAsDemo } from "./actions";
import styles from "./login.module.css";

const ENTRIES: [Role, string][] = [
  ["owner", "대표로 시작"],
  ["manager", "팀장으로 시작"],
  ["estimator", "견적담당으로 시작"],
];

/** The shared demo accounts, and the two customer pages a visitor can open without signing in. */
export function DemoEntry({
  next,
  waking,
  onAsleep,
}: {
  next: string;
  waking: boolean;
  onAsleep: () => void;
}) {
  const [error, action, pending] = useActionState(signInAsDemo, null);
  useEffect(() => {
    if (error?.asleep) onAsleep();
  }, [error, onAsleep]);
  return (
    <section className={styles.demo} aria-labelledby="demo-title">
      <h2 id="demo-title">데모로 둘러보기(매일 새벽 4시 초기화)</h2>
      <form action={action} className={styles.roles}>
        <input type="hidden" name="next" value={next} />
        {ENTRIES.map(([role, label]) => (
          <button
            key={role}
            type="submit"
            name="role"
            value={role}
            className="button-quiet"
            disabled={pending || waking}
          >
            {label}
          </button>
        ))}
      </form>
      {error && (
        <p role="alert" className={styles.error}>
          {error.message}
        </p>
      )}
      <h3>고객 화면 예시</h3>
      {/* Plain links: these are redirects to another page, not pages the router could load. */}
      {/* eslint-disable @next/next/no-html-link-for-pages */}
      <ul className={styles.examples}>
        <li>
          <a href="/demo/customer/pending">승인 대기 중인 견적</a>
        </li>
        <li>
          <a href="/demo/customer/progress">공사 진행 중인 견적</a>
        </li>
      </ul>
      {/* eslint-enable @next/next/no-html-link-for-pages */}
    </section>
  );
}
