import { Suspense } from "react";
import styles from "@/components/waking/waking.module.css";
import { safeNext } from "@/lib/safe-next";
import { WaitForServer } from "./WaitForServer";

/** Where proxy.ts sends a signed-in visitor while the API server sleeps. */
export default function WakePage({ searchParams }: PageProps<"/wake">) {
  return (
    <main className={styles.page}>
      <h1>sitequote</h1>
      <Suspense fallback={<p className="muted">불러오는 중…</p>}>
        <Wait searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Wait({
  searchParams,
}: Pick<PageProps<"/wake">, "searchParams">) {
  const { next } = await searchParams;
  return <WaitForServer next={safeNext(typeof next === "string" ? next : "")} />;
}
