import type { IntegrationKeyView } from "@sitequote/shared";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { LoadingNotice } from "@/components/waking/LoadingNotice";
import { messageFor } from "@/lib/action-messages";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { getMe } from "@/lib/me";
import listStyles from "../../list.module.css";
import { CreateKeyForm, RevokeButton } from "./KeyForms";

/** Keys partner sites (the jayeon homepage) use to send quote requests. Owners only. */
export default function IntegrationsPage() {
  return (
    <>
      <div className={listStyles.head}>
        <h1>연동</h1>
      </div>
      <p className="muted">
        홈페이지 같은 다른 서비스가 이 회사에 견적 요청을 보낼 때 쓰는 키입니다. 키는 만들 때 한 번만 보입니다.
      </p>
      <Suspense fallback={<LoadingNotice />}>
        <Keys />
      </Suspense>
    </>
  );
}

async function Keys() {
  const me = await getMe();
  if (me.role !== "owner") notFound();
  const result = await api<IntegrationKeyView[]>("GET", "/integration-keys");
  if (!result.ok) {
    if (result.status === 401) redirect("/login");
    if (result.status === 403) return <p role="alert">{messageFor(result)}</p>;
    throw new Error(`API GET /integration-keys failed: ${result.status} ${result.message}`);
  }
  return (
    <>
      <CreateKeyForm />
      {result.data.length === 0 ? (
        <p className="muted">아직 만든 키가 없습니다.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>이름</th>
              <th>키</th>
              <th>만든 날</th>
              <th>마지막 사용</th>
              <th>상태</th>
            </tr>
          </thead>
          <tbody>
            {result.data.map((k) => (
              <tr key={k.id}>
                <td>{k.name}</td>
                <td>
                  <code>{k.prefix}…</code>
                </td>
                <td className="tabular">{formatDate(k.createdAt)}</td>
                <td className="tabular">{k.lastUsedAt ? formatDate(k.lastUsedAt) : <span className="muted">없음</span>}</td>
                <td>{k.revokedAt ? <span className="muted">폐기됨</span> : <RevokeButton id={k.id} name={k.name} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
