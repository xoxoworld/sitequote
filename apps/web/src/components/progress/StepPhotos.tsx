"use client";

import type { StepPhotoView } from "@sitequote/shared";
import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore, useTransition } from "react";
import { deletePhoto } from "@/app/(staff)/quotes/[id]/progress-actions";
import { GONE_MESSAGE } from "@/lib/action-messages";
import { uploadMessage } from "@/lib/photo-upload";
import { MAX_PHOTO_BYTES, shrinkPhoto } from "@/lib/shrink-photo";
import { report } from "./ProgressNotice";
import styles from "./progress.module.css";

/** False in the server render and until hydration: a file picked before then would be lost. */
const useHydrated = () =>
  useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

const photoUrl = (id: string, size: "view" | "thumb") =>
  `/files/progress/photos/${id}/${size}`;

/** A step's photos: upload (shrunk here and sent one at a time), view, delete. */
export function StepPhotos(props: {
  stepId: string;
  stepName: string;
  photos: StepPhotoView[];
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [stage, setStage] = useState<"preparing" | "sending" | null>(null);
  const uploading = stage !== null;
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const hydrated = useHydrated();

  async function upload(files: FileList) {
    setStage("preparing");
    setMessage(null);
    let error: string | null = null;
    for (const file of Array.from(files)) {
      setStage("preparing");
      const photo = await shrinkPhoto(file);
      if (photo.size > MAX_PHOTO_BYTES) {
        error = `${file.name}: ${uploadMessage(413)}`;
        break;
      }
      setStage("sending");
      const body = new FormData();
      body.append("file", photo, file.name);
      try {
        const res = await fetch(
          `/files/progress/steps/${props.stepId}/photos`,
          { method: "POST", body },
        );
        if (res.status === 401) {
          router.push("/login");
          return;
        }
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as {
            message?: string;
          } | null;
          error =
            res.status === 404
              ? GONE_MESSAGE
              : `${file.name}: ${data?.message ?? uploadMessage(res.status)}`;
          break;
        }
      } catch {
        error = uploadMessage(503);
        break;
      }
    }
    setStage(null);
    report(error, setMessage);
    if (input.current) input.current.value = "";
    router.refresh();
  }

  return (
    <div className={styles.photos}>
      {props.photos.length > 0 && (
        <ul className={styles.grid} aria-label={`${props.stepName} 사진`}>
          {props.photos.map((photo, n) => (
            <li key={photo.id} className={styles.tile}>
              {photo.state === "ready" ? (
                <a
                  href={photoUrl(photo.id, "view")}
                  target="_blank"
                  rel="noreferrer"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- private, streamed per request */}
                  <img
                    src={photoUrl(photo.id, "thumb")}
                    alt={`${props.stepName} 사진 ${n + 1}`}
                    loading="lazy"
                  />
                  <span className="sr-only">크게 보기</span>
                </a>
              ) : (
                <span className={styles.placeholder} data-state={photo.state}>
                  {photo.state === "processing" ? "처리 중" : "처리 실패"}
                </span>
              )}
              {confirming === photo.id ? (
                <span className={styles.confirm}>
                  사진을 지울까요?
                  <button
                    type="button"
                    className="button-danger"
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        report(await deletePhoto(photo.id), setMessage);
                        setConfirming(null);
                      })
                    }
                  >
                    지우기
                  </button>
                  <button
                    type="button"
                    className="button-quiet"
                    onClick={() => setConfirming(null)}
                  >
                    취소
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="button-quiet"
                  aria-label={`${props.stepName} 사진 ${n + 1} 삭제`}
                  onClick={() => setConfirming(photo.id)}
                >
                  삭제
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className={styles.upload}>
        <label className={`button ${uploading ? styles.busy : ""}`}>
          {stage === "preparing"
            ? "사진 준비 중…"
            : stage === "sending"
              ? "올리는 중…"
              : "사진 올리기"}
          <input
            ref={input}
            className="sr-only"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            disabled={uploading || !hydrated}
            onChange={(e) => e.target.files?.length && upload(e.target.files)}
          />
        </label>
        <span className="muted">고객 진행 화면에 보입니다</span>
      </div>
      {message && (
        <p role="alert" className="error">
          {message}
        </p>
      )}
    </div>
  );
}
