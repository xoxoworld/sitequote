"use client";

import { useState, useTransition } from "react";
import { addStep } from "@/app/(staff)/quotes/[id]/progress-actions";
import styles from "./progress.module.css";

export function AddStepForm({ quoteId }: { quoteId: string }) {
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className={styles.add}
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) return setMessage("공정 이름을 입력해 주세요.");
        startTransition(async () => {
          const error = await addStep(quoteId, trimmed);
          setMessage(error);
          if (!error) setName("");
        });
      }}
    >
      <label>
        새 공정
        <input
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <button type="submit" disabled={pending}>
        공정 추가
      </button>
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}
    </form>
  );
}
