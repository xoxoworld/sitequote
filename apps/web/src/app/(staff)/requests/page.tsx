import type { MeView } from "@sitequote/shared";
import { Suspense } from "react";
import { apiOrRedirect } from "@/lib/api";

/** Placeholder until the request list (stage 3b, task 5). */
export default function RequestsPage() {
  return (
    <main>
      <h1>견적 요청</h1>
      <Suspense fallback={<p>불러오는 중…</p>}>
        <Me />
      </Suspense>
    </main>
  );
}

async function Me() {
  const me = await apiOrRedirect<MeView>("GET", "/me");
  return <p>{me.name}님으로 로그인했습니다.</p>;
}
