"use client";

import { useActionState, useState, useTransition } from "react";
import { createKey, revokeKey, type CreateKeyState } from "./actions";
import formStyles from "../../form.module.css";
import styles from "./integrations.module.css";

const EMPTY: CreateKeyState = { error: null, created: null };

export function CreateKeyForm() {
  const [state, action, pending] = useActionState(createKey, EMPTY);
  const [copied, setCopied] = useState(false);
  return (
    <>
      <form action={action} className={styles.create}>
        <label className={formStyles.field}>
          <span>키 이름</span>
          <input name="name" required maxLength={50} placeholder="jayeon 홈페이지" />
        </label>
        <button type="submit" disabled={pending}>
          {pending ? "만드는 중…" : "키 만들기"}
        </button>
      </form>
      {state.error && (
        <p role="alert" className="error">
          {state.error}
        </p>
      )}
      {state.created && (
        <div className={styles.created} role="status">
          <p>
            <strong>{state.created.name}</strong> 키를 만들었습니다. 이 키는 다시 볼 수 없습니다.
          </p>
          <code className={styles.key}>{state.created.key}</code>
          <button
            type="button"
            className="button-quiet"
            onClick={() =>
              void navigator.clipboard.writeText(state.created!.key).then(() => setCopied(true))
            }
          >
            {copied ? "복사했습니다" : "복사"}
          </button>
        </div>
      )}
    </>
  );
}

/** Revoking asks once more, since a partner site stops sending at once. */
export function RevokeButton({ id, name }: { id: string; name: string }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!asking)
    return (
      <button type="button" className="button-quiet" onClick={() => setAsking(true)}>
        폐기
      </button>
    );
  return (
    <span className={styles.confirm}>
      <span>{name} 키를 폐기할까요?</span>
      <button
        type="button"
        disabled={pending}
        onClick={() => start(async () => setError(await revokeKey(id)))}
      >
        {pending ? "폐기하는 중…" : "폐기"}
      </button>
      <button type="button" className="button-quiet" onClick={() => setAsking(false)}>
        취소
      </button>
      {error && (
        <span role="alert" className="error">
          {error}
        </span>
      )}
    </span>
  );
}
