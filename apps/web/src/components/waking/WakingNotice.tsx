import type { AwakeState } from "@/lib/awake";
import styles from "./waking.module.css";

export const WAKING_TEXT = "서버를 깨우는 중입니다. 최대 1분 정도 걸립니다.";
export const UNREACHABLE_TEXT =
  "서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.";

/** What to tell someone whose request waits for the free server to wake; nothing otherwise. */
export function WakingNotice({ state }: { state: AwakeState }) {
  if (state !== "waking" && state !== "failed") return null;
  return (
    <p role="status" className={styles.notice}>
      {state === "waking" ? WAKING_TEXT : UNREACHABLE_TEXT}
    </p>
  );
}
