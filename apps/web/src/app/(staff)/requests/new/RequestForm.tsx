"use client";

import { useActionState } from "react";
import { createRequest } from "./actions";
import styles from "../../form.module.css";

const EMPTY = { error: null, values: {} as Record<string, string> };

export function RequestForm() {
  const [state, action, pending] = useActionState(createRequest, EMPTY);
  const v = state.values;
  return (
    <form action={action} className={styles.form}>
      <div className={styles.row}>
        <label className={styles.field}>
          <span>고객 이름</span>
          <input
            name="customerName"
            defaultValue={v.customerName}
            required
            maxLength={50}
          />
        </label>
        <label className={styles.field}>
          <span>전화번호</span>
          <input
            name="customerPhone"
            defaultValue={v.customerPhone}
            required
            inputMode="tel"
            placeholder="010-1234-5678"
          />
        </label>
        <label className={styles.field}>
          <span>
            이메일 <span className="muted">선택</span>
          </span>
          <input
            name="customerEmail"
            type="email"
            defaultValue={v.customerEmail}
          />
        </label>
      </div>
      <div className={styles.row}>
        <label className={styles.field}>
          <span>공사 지역</span>
          <input
            name="region"
            defaultValue={v.region}
            required
            maxLength={50}
            placeholder="서울 강남구"
          />
        </label>
        <label className={styles.field}>
          <span>공사 분야</span>
          <input
            name="category"
            defaultValue={v.category}
            required
            maxLength={50}
            placeholder="리모델링"
          />
        </label>
      </div>
      <label className={styles.field}>
        <span>공사 내용</span>
        <textarea
          name="description"
          defaultValue={v.description}
          required
          maxLength={2000}
          rows={5}
        />
      </label>
      <div className={styles.actions}>
        <button type="submit" disabled={pending}>
          {pending ? "등록 중…" : "등록"}
        </button>
        <p className="error" role="status">
          {state.error}
        </p>
      </div>
    </form>
  );
}
