import { Suspense } from "react";
import { demoEnabled } from "@/lib/server-env";
import { LoginPanel } from "./LoginPanel";
import styles from "./login.module.css";

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className={styles.page}>
      <section className={styles.card}>
        <h1 className={styles.title}>sitequote</h1>
        <p className={styles.lead}>직원 로그인</p>
        <Suspense fallback={null}>
          <FormWithNext searchParams={searchParams} />
        </Suspense>
      </section>
    </main>
  );
}

async function FormWithNext({ searchParams }: Pick<PageProps<"/login">, "searchParams">) {
  const { next } = await searchParams;
  return <LoginPanel next={typeof next === "string" ? next : ""} demo={demoEnabled()} />;
}
