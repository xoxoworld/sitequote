"use client";

import { useActionState } from "react";
import { signIn } from "./actions";
import styles from "./login.module.css";

export function LoginForm({ next, waking }: { next: string; waking: boolean }) {
  const [error, action, pending] = useActionState(signIn, null);
  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="next" value={next} />
      <label className={styles.field}>
        <span>이메일</span>
        <input name="email" type="email" autoComplete="username" required />
      </label>
      <label className={styles.field}>
        <span>비밀번호</span>
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      <button type="submit" disabled={pending || waking}>
        {pending ? "로그인 중…" : "로그인"}
      </button>
      <p role="alert" className={styles.error}>
        {error}
      </p>
    </form>
  );
}
