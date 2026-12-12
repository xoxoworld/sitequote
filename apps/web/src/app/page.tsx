import { Suspense } from "react";
import { connection } from "next/server";
import { fetchApiReadiness } from "@/lib/apiHealth";

const LABEL = { up: "정상", down: "응답 없음", unknown: "알 수 없음" } as const;

async function ApiStatus() {
  await connection(); // Checked per request, never at build time.
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
  const readiness = await fetchApiReadiness(apiUrl);

  if (readiness.database === "unknown" && readiness.redis === "unknown" && !readiness.ok) {
    return <p role="status">API에 연결할 수 없습니다.</p>;
  }
  return (
    <dl>
      <dt>API</dt>
      <dd>{readiness.ok ? "정상" : "일부 장애"}</dd>
      <dt>데이터베이스</dt>
      <dd>{LABEL[readiness.database]}</dd>
      <dt>Redis</dt>
      <dd>{LABEL[readiness.redis]}</dd>
    </dl>
  );
}

export default function Home() {
  return (
    <main>
      <h1>sitequote</h1>
      <Suspense fallback={<p>상태 확인 중…</p>}>
        <ApiStatus />
      </Suspense>
    </main>
  );
}
